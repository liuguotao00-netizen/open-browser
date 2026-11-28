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

// Only the hash of the browser's own history entry is durable. Keep the
// checkpoint in step with ownership and pending writes, before input dispatch.
export class TabRecovery {
  constructor(registry) {
    this.save = registry.db.prepare('INSERT OR REPLACE INTO resumable_tabs(task,page,origin,entry,expires) VALUES(?,?,?,?,?)');
    this.remove = registry.db.prepare('DELETE FROM resumable_tabs WHERE task=?');
    this.entries = new WeakMap();
  }

  refresh(ws) {
    if (this.closed || !ws.resumeOnRestart) return;
    let state = this.entries.get(ws);
    if (!state) {
      state = {};
      this.entries.set(ws,state);
    }
    const [tab] = ws.pages.values();
    const eligible = ws.mode === 'agent' && !ws.finishing && !ws.securityChallenge && !ws.guardLost &&
      tab && !tab.dialog && !tab.needsSubmissionReview && !tab.page.isClosed() &&
      ws.origins.has(URL.parse(tab.page.url())?.origin) && ![...ws.jobs].some(job => job.kind === 'act');
    if (state.saved && (!eligible || state.documentId !== tab.documentId)) {
      this.remove.run(ws.id);
      state.saved = false;
    }
    if (!eligible) return;
    if (state.documentId !== tab.documentId || !state.identity) {
      if (state.documentId === tab.documentId && state.pending) return state.pending;
      const documentId = tab.documentId;
      state.documentId = documentId;
      state.identity = null;
      state.pending = identify(tab.page).catch(() => null).then(identity => {
        if (state.documentId !== documentId) return;
        state.pending = null;
        if (!this.closed && identity && tab.documentId === documentId && ws.pages.get(tab.id) === tab &&
            identity.origin === URL.parse(tab.page.url())?.origin && ws.origins.has(identity.origin)) {
          state.identity = identity;
          this.refresh(ws);
        }
      });
      return state.pending;
    }
    if (!state.saved || Date.now() >= state.renewAt) {
      const now = Date.now();
      this.save.run(ws.id,tab.id,state.identity.origin,state.identity.entry,now+86400000);
      state.saved = true;
      state.renewAt = now + 60000;
    }
  }
}

export async function restoreApprovedTabs(engine, registry) {
  const rows = registry.db.prepare(`SELECT r.*, t.name, t.owner, t.agentName FROM resumable_tabs r
    JOIN tasks t ON r.task=t.id WHERE r.expires>? AND (t.owner='local' OR t.owner IN (SELECT id FROM clients))`).all(Date.now());
  registry.db.prepare(`DELETE FROM resumable_tabs WHERE expires<=? OR task IN
    (SELECT id FROM tasks WHERE owner!='local' AND owner NOT IN (SELECT id FROM clients))`).run(Date.now());
  const consume = registry.db.prepare('DELETE FROM resumable_tabs WHERE task=?');
  if (!rows.length) return;
  const origins = new Set(rows.map(row => row.origin));
  const candidates = await Promise.all(engine.sharedContext.pages()
    .filter(page => origins.has(URL.parse(page.url())?.origin)).map(page => identify(page).catch(() => null)));
  for (const row of rows) {
    const matches = candidates.filter(item => item?.origin === row.origin && item.entry === row.entry);
    if (matches.length !== 1 || registry.hasDelegates(row.task)) {
      consume.run(row.task);
      continue;
    }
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
      consume.run(row.task);
      if (ws) await engine.call('closeWorkspace',{workspaceId:row.task},row.owner);
    }
  }
}
