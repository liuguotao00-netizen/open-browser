'use strict';

function workspaceTitle({ agentName, name, mode }) {
  const agent = agentName || 'Agent';
  const task = typeof name === 'string' && name.trim() ? name.trim() : globalThis.openBrowserI18n.t("Untitled task");
  const title = agent + ' · ' + task;
  return mode === 'human' ? globalThis.openBrowserI18n.t("Human · {0}", title) : title;
}

function workspaceNeedsName({ name }) {
  return !(typeof name === 'string' && name.trim());
}

globalThis.openBrowserWorkspaceTitle = workspaceTitle;
globalThis.openBrowserWorkspaceNeedsName = workspaceNeedsName;
