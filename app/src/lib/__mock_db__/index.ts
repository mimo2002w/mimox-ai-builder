// Development mock Prisma client
// In-memory store backed by JSON file. Switches to real @prisma/client in production.

import * as fs from "fs";
import * as path from "path";

const STORE_FILE = path.join(process.cwd(), ".mimox_dev_db.json");

type Store = {
  users: any[];
  projects: any[];
  projectFiles: any[];
  aiActivities: any[];
  workspaces: any[];
  projectMembers: any[];
  accounts: any[];
  sessions: any[];
  verificationTokens: any[];
  projectInvites: any[];
  auditLogs: any[];
  settings: any[];
  conversations: any[];
  chatMessages: any[];
};

function loadStore(): Store {
  const defaults: Store = {
    users: [],
    projects: [],
    projectFiles: [],
    aiActivities: [],
    workspaces: [],
    projectMembers: [],
    accounts: [],
    sessions: [],
    verificationTokens: [],
    projectInvites: [],
    auditLogs: [],
    settings: [],
    conversations: [],
    chatMessages: [],
  };
  try {
    if (fs.existsSync(STORE_FILE)) {
      // Merge over defaults: DB files written before a model was added
      // lack its array, and undefined arrays made conversation/message
      // persistence throw (silently swallowed by callers' catch blocks).
      const parsed = JSON.parse(fs.readFileSync(STORE_FILE, "utf-8"));
      const merged: Store = { ...defaults, ...parsed };
      for (const key of Object.keys(defaults) as Array<keyof Store>) {
        if (!Array.isArray(merged[key])) merged[key] = [];
      }
      return merged;
    }
  } catch {}
  return defaults;
}

function saveStore(store: Store) {
  try {
    fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 2));
  } catch {}
}

function cuid() {
  return "c" + Math.random().toString(36).slice(2, 12) + Date.now().toString(36).slice(-6);
}

const store = loadStore();

interface FindArgs {
  where: any;
  select?: any;
  include?: any;
  orderBy?: any;
  take?: number;
  skip?: number;
  distinct?: any[];
}

function applyWhere<T>(items: T[], where: any): T[] {
  return items.filter((item) => {
    for (const [key, val] of Object.entries(where)) {
      if (key === "AND" || key === "OR" || key === "NOT") continue;
      if ((item as any)[key] !== val) return false;
    }
    return true;
  });
}

function applySelect<T>(item: T, select: any): any {
  if (!select) return item;
  const result: any = {};
  for (const key of Object.keys(select)) {
    if (select[key] === true) {
      result[key] = (item as any)[key];
    } else if (typeof select[key] === "object") {
      // nested select/include
      result[key] = applySelect((item as any)[key], select[key]);
    }
  }
  return result;
}

function applyInclude<T>(item: T, include: any): any {
  if (!include) return item;
  const result: any = { ...item };
  for (const [relName, relConfig] of Object.entries(include)) {
    const config: any = relConfig === true ? {} : (relConfig || {});
    if (relName === "_count") {
      const sel = (config as any).select || {};
      const count: any = {};
      if (sel.files) count.files = store.projectFiles.filter((f: any) => f.projectId === (item as any).id).length;
      if (sel.aiActivities) count.aiActivities = store.aiActivities.filter((a: any) => a.projectId === (item as any).id).length;
      if (sel.terminalSessions) count.terminalSessions = 0;
      result._count = count;
      continue;
    }
    let related: any;
    if (relName === "files") related = store.projectFiles.filter((f: any) => f.projectId === (item as any).id);
    else if (relName === "members") related = store.projectMembers.filter((m: any) => m.projectId === (item as any).id);
    else if (relName === "aiActivities") related = store.aiActivities.filter((a: any) => a.projectId === (item as any).id);
    else if (relName === "workspace") related = store.workspaces.find((w: any) => w.id === (item as any).workspaceId) || null;
    else if (relName === "user") related = store.users.find((u: any) => u.id === (item as any).userId) || null;
    else related = null;

    if (Array.isArray(related)) {
      let items = [...related];
      if (config.where) items = applyWhere(items, config.where);
      if (config.orderBy) items = applyOrderBy(items, config.orderBy);
      if (config.skip) items = items.slice(config.skip);
      if (config.take) items = items.slice(0, config.take);
      items = items.map((i: any) => applySelect(applyInclude(i, config.include), config.select));
      result[relName] = items;
    } else if (related && typeof related === "object") {
      result[relName] = applySelect(applyInclude(related, config.include), config.select);
    } else {
      result[relName] = related;
    }
  }
  return result;
}

function applyOrderBy<T>(items: T[], orderBy: any): T[] {
  if (!orderBy) return items;
  const orders = Array.isArray(orderBy) ? orderBy : [orderBy];
  return [...items].sort((a, b) => {
    for (const o of orders) {
      const field = typeof o === "string" ? o : Object.keys(o)[0];
      const dir = typeof o === "string" ? "asc" : Object.values(o)[0];
      const av = (a as any)[field];
      const bv = (b as any)[field];
      if (av == null && bv == null) continue;
      if (av == null) return dir === "asc" ? 1 : -1;
      if (bv == null) return dir === "asc" ? -1 : 1;
      const cmp = av < bv ? -1 : av > bv ? 1 : 0;
      if (cmp !== 0) return dir === "asc" ? cmp : -cmp;
    }
    return 0;
  });
}

const mockTx = {
  user: {
    create: (args: any) => {
      const id = cuid();
      const user = { id, ...args.data, createdAt: new Date(), updatedAt: new Date() };
      store.users.push(user);
      saveStore(store);
      return user;
    },
    findUnique: (args: any) => {
      const item = store.users.find((u) => u.id === args.where.id || u.email === args.where.email);
      if (!item) return null;
      return applySelect(applyInclude(item, args.include), args.select);
    },
    findMany: (args: any) => {
      let items = [...store.users];
      if (args.where) items = applyWhere(items, args.where);
      if (args.orderBy) items = applyOrderBy(items, args.orderBy);
      if (args.skip) items = items.slice(args.skip);
      if (args.take) items = items.slice(0, args.take);
      return items.map((i) => applySelect(applyInclude(i, args.include), args.select));
    },
    update: (args: any) => {
      const idx = store.users.findIndex((u) => u.id === args.where.id);
      if (idx === -1) return null;
      store.users[idx] = { ...store.users[idx], ...args.data, updatedAt: new Date() };
      saveStore(store);
      return applySelect(applyInclude(store.users[idx], args.include), args.select);
    },
    delete: (args: any) => {
      const idx = store.users.findIndex((u) => u.id === args.where.id);
      if (idx === -1) return null;
      const removed = store.users.splice(idx, 1)[0];
      saveStore(store);
      return removed;
    },
    count: (args: any) => {
      let items = [...store.users];
      if (args.where) items = applyWhere(items, args.where);
      return items.length;
    },
  },
  project: {
    create: (args: any) => {
      const id = cuid();
      const project = { id, ...args.data, createdAt: new Date(), updatedAt: new Date() };
      store.projects.push(project);
      saveStore(store);
      return project;
    },
    findFirst: (args: any) => {
      let items = [...store.projects];
      if (args.where) items = applyWhere(items, args.where);
      if (args.orderBy) items = applyOrderBy(items, args.orderBy);
      const item = items[0];
      if (!item) return null;
      return applySelect(applyInclude(item, args.include), args.select);
    },
    findMany: (args: any) => {
      let items = [...store.projects];
      if (args.where) items = applyWhere(items, args.where);
      if (args.orderBy) items = applyOrderBy(items, args.orderBy);
      if (args.skip) items = items.slice(args.skip);
      if (args.take) items = items.slice(0, args.take);
      return items.map((i) => applySelect(applyInclude(i, args.include), args.select));
    },
    update: (args: any) => {
      const idx = store.projects.findIndex((p) => p.id === args.where.id);
      if (idx === -1) return null;
      store.projects[idx] = { ...store.projects[idx], ...args.data, updatedAt: new Date() };
      saveStore(store);
      return applySelect(applyInclude(store.projects[idx], args.include), args.select);
    },
    delete: (args: any) => {
      const idx = store.projects.findIndex((p) => p.id === args.where.id);
      if (idx === -1) return null;
      const removed = store.projects.splice(idx, 1)[0];
      saveStore(store);
      return removed;
    },
    count: (args: any) => {
      let items = [...store.projects];
      if (args.where) items = applyWhere(items, args.where);
      return items.length;
    },
  },
  projectFile: {
    create: (args: any) => {
      const id = cuid();
      const file = { id, ...args.data, createdAt: new Date(), updatedAt: new Date() };
      store.projectFiles.push(file);
      saveStore(store);
      return file;
    },
    findFirst: (args: any) => {
      let items = [...store.projectFiles];
      if (args.where) items = applyWhere(items, args.where);
      if (args.orderBy) items = applyOrderBy(items, args.orderBy);
      const item = items[0];
      if (!item) return null;
      return applySelect(applyInclude(item, args.include), args.select);
    },
    findMany: (args: any) => {
      let items = [...store.projectFiles];
      if (args.where) items = applyWhere(items, args.where);
      if (args.orderBy) items = applyOrderBy(items, args.orderBy);
      if (args.skip) items = items.slice(args.skip);
      if (args.take) items = items.slice(0, args.take);
      return items.map((i) => applySelect(applyInclude(i, args.include), args.select));
    },
    update: (args: any) => {
      const idx = store.projectFiles.findIndex((f) => f.id === args.where.id);
      if (idx === -1) return null;
      store.projectFiles[idx] = { ...store.projectFiles[idx], ...args.data, updatedAt: new Date() };
      saveStore(store);
      return applySelect(applyInclude(store.projectFiles[idx], args.include), args.select);
    },
    delete: (args: any) => {
      const idx = store.projectFiles.findIndex((f) => f.id === args.where.id);
      if (idx === -1) return null;
      const removed = store.projectFiles.splice(idx, 1)[0];
      saveStore(store);
      return removed;
    },
    count: (args: any) => {
      let items = [...store.projectFiles];
      if (args.where) items = applyWhere(items, args.where);
      return items.length;
    },
  },
  aIActivity: {
    create: (args: any) => {
      const id = cuid();
      const activity = { id, ...args.data, createdAt: new Date() };
      store.aiActivities.push(activity);
      saveStore(store);
      return activity;
    },
    findFirst: (args: any) => {
      let items = [...store.aiActivities];
      if (args.where) items = applyWhere(items, args.where);
      if (args.orderBy) items = applyOrderBy(items, args.orderBy);
      const item = items[0];
      if (!item) return null;
      return applySelect(applyInclude(item, args.include), args.select);
    },
    findMany: (args: any) => {
      let items = [...store.aiActivities];
      if (args.where) items = applyWhere(items, args.where);
      if (args.orderBy) items = applyOrderBy(items, args.orderBy);
      if (args.skip) items = items.slice(args.skip);
      if (args.take) items = items.slice(0, args.take);
      return items.map((i) => applySelect(applyInclude(i, args.include), args.select));
    },
    update: (args: any) => {
      const idx = store.aiActivities.findIndex((a) => a.id === args.where.id);
      if (idx === -1) return null;
      store.aiActivities[idx] = { ...store.aiActivities[idx], ...args.data };
      saveStore(store);
      return applySelect(applyInclude(store.aiActivities[idx], args.include), args.select);
    },
    count: (args: any) => {
      let items = [...store.aiActivities];
      if (args.where) items = applyWhere(items, args.where);
      return items.length;
    },
  },
  workspace: {
    create: (args: any) => {
      const id = cuid();
      const ws = { id, ...args.data, createdAt: new Date(), updatedAt: new Date() };
      store.workspaces.push(ws);
      saveStore(store);
      return ws;
    },
    findFirst: (args: any) => {
      let items = [...store.workspaces];
      if (args.where) items = applyWhere(items, args.where);
      const item = items[0];
      if (!item) return null;
      return applySelect(applyInclude(item, args.include), args.select);
    },
    findMany: (args: any) => {
      let items = [...store.workspaces];
      if (args.where) items = applyWhere(items, args.where);
      return items.map((i) => applySelect(applyInclude(i, args.include), args.select));
    },
  },
  projectMember: {
    create: (args: any) => {
      const id = cuid();
      const m = { id, ...args.data, joinedAt: new Date() };
      store.projectMembers.push(m);
      saveStore(store);
      return m;
    },
    findMany: (args: any) => {
      let items = [...store.projectMembers];
      if (args.where) items = applyWhere(items, args.where);
      return items.map((i) => applySelect(applyInclude(i, args.include), args.select));
    },
  },
  account: {
    create: (args: any) => {
      const id = cuid();
      const acc = { id, ...args.data };
      store.accounts.push(acc);
      saveStore(store);
      return acc;
    },
    findMany: (args: any) => {
      let items = [...store.accounts];
      if (args.where) items = applyWhere(items, args.where);
      return items;
    },
  },
  session: {
    create: (args: any) => {
      const id = cuid();
      const s = { id, ...args.data };
      store.sessions.push(s);
      saveStore(store);
      return s;
    },
    findUnique: (args: any) => {
      return store.sessions.find((s) => s.sessionToken === args.where.sessionToken) || null;
    },
    delete: (args: any) => {
      const idx = store.sessions.findIndex((s) => s.sessionToken === args.where.sessionToken);
      if (idx === -1) return null;
      return store.sessions.splice(idx, 1)[0];
    },
  },
  verificationToken: {
    create: (args: any) => {
      const vt = { ...args.data };
      store.verificationTokens.push(vt);
      saveStore(store);
      return vt;
    },
    findFirst: (args: any) => {
      const items = args?.where
        ? store.verificationTokens.filter((t: any) =>
            Object.entries(args.where).every(([k, v]: any) => t[k] === v)
          )
        : store.verificationTokens;
      return items[0] || null;
    },
    findMany: (args: any) => {
      let items = [...store.verificationTokens];
      if (args?.where) {
        items = items.filter((t: any) =>
          Object.entries(args.where).every(([k, v]: any) => t[k] === v)
        );
      }
      return items;
    },
    delete: (args: any) => {
      const idx = store.verificationTokens.findIndex(
        (t: any) => args.where?.token && t.token === args.where.token
      );
      if (idx === -1) return null;
      const removed = store.verificationTokens.splice(idx, 1)[0];
      saveStore(store);
      return removed;
    },
    deleteMany: (args: any) => {
      const before = store.verificationTokens.length;
      store.verificationTokens = store.verificationTokens.filter(
        (t: any) =>
          !Object.entries(args?.where || {}).every(([k, v]: any) => t[k] === v)
      );
      saveStore(store);
      return { count: before - store.verificationTokens.length };
    },
  },
  conversation: {
    create: (args: any) => {
      const c = { id: cuid(), createdAt: new Date(), updatedAt: new Date(), ...args.data };
      store.conversations.push(c);
      saveStore(store);
      return c;
    },
    findFirst: (args: any) => {
      let items = [...store.conversations];
      if (args?.where) items = items.filter((c: any) => Object.entries(args.where).every(([k, v]: any) => c[k] === v));
      const item = items[0];
      if (!item) return null;
      return applySelect(applyInclude(item, args?.include), args?.select);
    },
    findMany: (args: any) => {
      let items = [...store.conversations];
      if (args?.where) items = items.filter((c: any) => Object.entries(args.where).every(([k, v]: any) => c[k] === v));
      if (args?.orderBy) {
        const [field, dir] = Object.entries(args.orderBy)[0] as any;
        items.sort((a: any, b: any) => {
          const av = a[field], bv = b[field];
          return dir === "asc" ? (av < bv ? -1 : 1) : av > bv ? -1 : 1;
        });
      }
      return items.map((i: any) => applySelect(applyInclude(i, args?.include), args?.select));
    },
    update: (args: any) => {
      const idx = store.conversations.findIndex((c: any) => c.id === args.where.id);
      if (idx === -1) return null;
      store.conversations[idx] = { ...store.conversations[idx], ...args.data, updatedAt: new Date() };
      saveStore(store);
      return applySelect(applyInclude(store.conversations[idx], args?.include), args?.select);
    },
  },
  chatMessage: {
    create: (args: any) => {
      const m = { id: cuid(), createdAt: new Date(), ...args.data };
      store.chatMessages.push(m);
      saveStore(store);
      return m;
    },
    findMany: (args: any) => {
      let items = [...store.chatMessages];
      if (args?.where) items = items.filter((m: any) => Object.entries(args.where).every(([k, v]: any) => m[k] === v));
      if (args?.orderBy) {
        const [field, dir] = Object.entries(args.orderBy)[0] as any;
        items.sort((a: any, b: any) => {
          const av = a[field], bv = b[field];
          return dir === "asc" ? (av < bv ? -1 : 1) : av > bv ? -1 : 1;
        });
      }
      return items.map((i: any) => applySelect(applyInclude(i, args?.include), args?.select));
    },
    count: (args: any) => {
      let items = [...store.chatMessages];
      if (args?.where) items = items.filter((m: any) => Object.entries(args.where).every(([k, v]: any) => m[k] === v));
      return items.length;
    },
  },
  auditLog: {
    create: (args: any) => {
      const entry = { id: cuid(), createdAt: new Date(), ...args.data };
      store.auditLogs.push(entry);
      saveStore(store);
      return entry;
    },
    findMany: (args: any) => {
      let items = [...store.auditLogs];
      if (args?.where) items = items.filter((l: any) => Object.entries(args.where).every(([k, v]: any) => l[k] === v));
      if (args?.orderBy) {
        const [field, dir] = Object.entries(args.orderBy)[0] as any;
        items.sort((a: any, b: any) => {
          const av = a[field], bv = b[field];
          return dir === "asc" ? (av < bv ? -1 : 1) : av > bv ? -1 : 1;
        });
      }
      if (args?.skip) items = items.slice(args.skip);
      if (args?.take) items = items.slice(0, args.take);
      return items.map((i: any) => applySelect(applyInclude(i, args?.include), args?.select));
    },
    count: (args: any) => {
      let items = [...store.auditLogs];
      if (args?.where) items = items.filter((l: any) => Object.entries(args.where).every(([k, v]: any) => l[k] === v));
      return items.length;
    },
  },
};

export const prisma = {
  user: mockTx.user,
  project: mockTx.project,
  projectFile: mockTx.projectFile,
  aIActivity: mockTx.aIActivity,
  workspace: mockTx.workspace,
  projectMember: mockTx.projectMember,
  account: mockTx.account,
  session: mockTx.session,
  verificationToken: mockTx.verificationToken,
  conversation: mockTx.conversation,
  chatMessage: mockTx.chatMessage,
  auditLog: mockTx.auditLog,
  $disconnect: async () => {},
  $connect: async () => {},
  $transaction: async (fn: any) => fn(mockTx),
};

export default prisma;
