import { platformOf } from '../../electron/agentPlatforms.mjs';

// The existing readers also return [] on failure. An empty response cannot prove absence.
function names(items) {
  return new Set((Array.isArray(items) ? items : []).filter((s) => typeof s === 'string' && s.trim()));
}

function compare(before, after) {
  const comparable = !!before.size && !!after.size;
  return {
    comparable,
    from: [...before].filter((name) => !after.has(name)),
    to: [...after].filter((name) => !before.has(name)),
    shared: [...before].filter((name) => after.has(name)),
  };
}

async function read(load, timeout) {
  let timer;
  try {
    return await Promise.race([load(), new Promise((resolve) => { timer = setTimeout(resolve, timeout); })]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Only compare like lists. MCP configuration in aiTools does not establish a live connection.
export async function workspaceToolDiff(api, roomId, platforms, from, to, timeout = 6000) {
  const ids = [from, to].filter((id) => platformOf(id)?.connect === 'native' && platforms.some((p) => p.id === id && p.connected));
  const [tools, ...commands] = await Promise.all([
    ids.length ? read(() => api.aiTools(roomId, { ais: ids }), timeout) : null,
    ...ids.map((id) => read(() => api.aiCommands(roomId, id), timeout)),
  ]);
  const inventory = (id) => {
    const i = ids.indexOf(id);
    const rows = Array.isArray(commands[i]) ? commands[i] : [];
    const servers = rows.filter((r) => r?.kind === 'server');
    const configured = i >= 0 && Array.isArray(tools?.[id]?.mcpServers) ? tools[id].mcpServers : [];
    const connected = names(servers.filter((s) => ['connected', 'ready'].includes(s.status)).map((s) => s.name));
    const known = names([...servers, ...configured].map((s) => s?.name));
    return {
      skills: names(rows.filter((r) => r?.group === 'skill').map((r) => r.name)),
      plugins: names(i >= 0 ? tools?.[id]?.plugins : null),
      mcp: connected,
      unverified: [...known].filter((name) => !connected.has(name)),
    };
  };
  const a = inventory(from);
  const b = inventory(to);
  return {
    skills: compare(a.skills, b.skills),
    plugins: compare(a.plugins, b.plugins),
    mcp: { ...compare(a.mcp, b.mcp), unverifiedFrom: a.unverified, unverifiedTo: b.unverified },
  };
}
