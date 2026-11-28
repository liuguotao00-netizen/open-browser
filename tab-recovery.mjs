import {createHash} from 'node:crypto';

// Read the browser-generated navigation entry in a fresh isolated world.
// Page scripts cannot substitute a value for this getter.
async function identify(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const {frameTree} = await cdp.send('Page.getFrameTree');
    const {executionContextId} = await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'open-browser-resume'});
    const {result} = await cdp.send('Runtime.evaluate',{contextId:executionContextId,
      expression:'window.navigation?.currentEntry?.key'});
    if (typeof result.value !== 'string' || !/^[a-f0-9-]{36}$/i.test(result.value)) return null;
    const {targetInfo} = await cdp.send('Target.getTargetInfo');
    return {page, targetId:targetInfo.targetId, origin:URL.parse(targetInfo.url)?.origin,
      entry:createHash('sha256').update(result.value).digest('hex')};
  } finally { await cdp.detach().catch(() => {}); }
}

export async function rememberApprovedTabs(engine, registry) {
  const save = registry.db.prepare('INSERT OR REPLACE INTO resumable_tabs VALUES(?,?,?,?,?)');
  for (const ws of engine.workspaces.values()) {
    if (!ws.resumeOnRestart || !ws.singleTab || ws.mode !== 'agent' || ws.pending || ws.finishing ||
        ws.securityChallenge || ws.guardLost || registry.hasDelegates(ws.id)) continue;
    const [tab] = ws.pages.values();
    if (!tab || tab.dialog || tab.needsSubmissionReview || tab.page.isClosed()) continue;
    const identity = await identify(tab.page).catch(() => null);
    if (identity && ws.origins.has(identity.origin) && ws.pages.get(tab.id) === tab && ws.mode === 'agent')
      save.run(ws.id,tab.id,identity.origin,identity.entry,Date.now()+86400000);
  }
}

export async function restoreApprovedTabs(engine, registry) {
  const rows = registry.db.prepare(`SELECT r.*, t.name, t.owner, t.agentName FROM resumable_tabs r
    JOIN tasks t ON r.task=t.id WHERE r.expires>? AND (t.owner='local' OR t.owner IN (SELECT id FROM clients))`).all(Date.now());
  registry.db.exec('DELETE FROM resumable_tabs');
  if (!rows.length) return;
  const origins = new Set(rows.map(row => row.origin));
  const candidates = await Promise.all(engine.sharedContext.pages()
    .filter(page => origins.has(URL.parse(page.url())?.origin)).map(page => identify(page).catch(() => null)));
  for (const row of rows) {
    const matches = candidates.filter(item => item?.origin === row.origin && item.entry === row.entry);
    if (matches.length !== 1 || registry.hasDelegates(row.task)) continue;
    const [match] = matches;
    let ws;
    try {
      await engine.create({name:row.name,agentName:row.agentName},row.owner,row.task);
      ws = engine.workspaces.get(row.task);
      const offer = await engine.call('offerCurrentTab',{workspaceId:row.task,targetId:match.targetId,
        origin:row.origin,resumeOnRestart:true},row.owner,'desktop');
      if ((await identify(match.page))?.entry !== row.entry || !ws.offer) throw Error('navigation_changed');
      ws.offer.restoredPageId = row.page;
      await registry.call(engine,row.owner,'adoptCurrentTab',{workspaceId:row.task,adoptionToken:offer.adoptionToken});
    } catch {
      if (ws) await engine.call('closeWorkspace',{workspaceId:row.task},row.owner);
    }
  }
}
