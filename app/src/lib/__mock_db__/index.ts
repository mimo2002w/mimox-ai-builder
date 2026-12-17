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
  workspaceMembers: any[];
  projectMembers: any[];
  accounts: any[];
  sessions: any[];
  verificationTokens: any[];
  projectInvites: any[];
  auditLogs: any[];
  settings: any[];
  conversations: any[];
  chatMessages: any[];
  kiloSessions: any[];
  kiloSessionMessages: any[];
  terminalSessions: any[];
  idempotencyKeys: any[];
};

function loadStore(): Store {
  const defaults: Store = {
    users: [],
    projects: [],
    projectFiles: [],
    aiActivities: [],
    workspaces: [],
    workspaceMembers: [],
    projectMembers: [],
    accounts: [],
    sessions: [],
    verificationTokens: [],
    projectInvites: [],
    auditLogs: [],
    settings: [],
    conversations: [],
    chatMessages: [],
    kiloSessions: [],
    kiloSessionMessages: [],
    terminalSessions: [],
    idempotencyKeys: [],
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

const MODEL_DEFAULTS: Record<string, any> = {
  user: { role: "USER", tokenVersion: 0 },
  project: { status: "IDLE", isPublic: false, isArchived: false },
  projectFile: {
    version: 1,
    isBinary: false,
    isDirectory: false,
    isArchived: false,
    size: 0,
  },
  account: {},
  session: {},
  verificationToken: {},
  workspace: {},
  workspaceMember: { role: "MEMBER" },
  projectMember: { role: "MEMBER" },
  aiActivity: { status: "PENDING" },
  terminalSession: { status: "IDLE", shell: "bash", workingDir: "/" },
  projectInvite: { role: "MEMBER", status: "PENDING" },
  auditLog: {},
  setting: {},
  conversation: { title: "New conversation" },
  chatMessage: {},
  kiloSession: { status: "CREATED" },
  kiloSessionMessage: {},
};

// Unique constraints mirrored from the Prisma schema (@unique / @@unique).
const UNIQUE_CONSTRAINTS: Record<string, string[][]> = {
  user: [["email"]],
  account: [["provider", "providerAccountId"]],
  session: [["sessionToken"]],
  verificationToken: [["token"], ["identifier", "token"]],
  workspace: [["slug"]],
  workspaceMember: [["workspaceId", "userId"]],
  projectMember: [["projectId", "userId"]],
  projectFile: [["projectId", "path"]],
  projectInvite: [["token"]],
  setting: [["key"]],
  idempotencyKey: [["key"]],
};

function argsOrEmpty(args: any): any {
  return args || {};
}

function applyDefaults(model: string, data: any): any {
  const defaults = MODEL_DEFAULTS[model] || {};
  const out = { ...defaults, ...data };
  for (const [key, value] of Object.entries(defaults)) {
    if (out[key] === undefined || out[key] === null) out[key] = value;
  }
  return out;
}

class PrismaUniqueConstraintError extends Error {
  readonly code = "P2002";
  constructor(public readonly model: string, public readonly fields: string[]) {
    super(
      `Unique constraint violation on ${model}(${fields.join(", ")})`,
    );
    this.name = "PrismaUniqueConstraintError";
  }
}

function enforceUnique(model: string, data: any): void {
  const constraints = UNIQUE_CONSTRAINTS[model];
  if (!constraints) return;
  const storeKey: any = {
    user: "users",
    account: "accounts",
    session: "sessions",
    verificationToken: "verificationTokens",
    workspace: "workspaces",
    workspaceMember: "workspaceMembers",
    projectMember: "projectMembers",
    project: "projects",
    projectFile: "projectFiles",
    projectInvite: "projectInvites",
    setting: "settings",
    idempotencyKey: undefined, // handled inline via prisma.idempotencyKey
    aiActivity: "aiActivities",
    terminalSession: "terminalSessions",
    auditLog: "auditLogs",
    conversation: "conversations",
    chatMessage: "chatMessages",
    kiloSession: "kiloSessions",
    kiloSessionMessage: "kiloSessionMessages",
  }[model];
  if (!storeKey) return;
  const items = store[storeKey as keyof Store];
  for (const fields of constraints) {
    const exists = items.some(
      (item: any) =>
        fields.every((f) => data[f] !== undefined && data[f] !== null && item[f] === data[f]),
    );
    if (exists) {
      throw new PrismaUniqueConstraintError(model, fields);
    }
  }
}

const mockTx = {
  user: {
    create: async (args: any) => {
      const a = argsOrEmpty(args);
      const data = applyDefaults("user", a.data || {});
      enforceUnique("user", data);
      const id = cuid();
      const user = { id, ...data, createdAt: new Date(), updatedAt: new Date() };
      store.users.push(user);
      saveStore(store);
      return applySelect(applyInclude(user, a.include), a.select);
    },
    findUnique: async (args: any) => {
      const a = argsOrEmpty(args);
      const item = store.users.find((u) => u.id === a.where?.id || u.email === a.where?.email);
      if (!item) return null;
      return applySelect(applyInclude(item, a.include), a.select);
    },
    findMany: async (args: any) => {
      const a = argsOrEmpty(args);
      let items = [...store.users];
      if (a.where) items = applyWhere(items, a.where);
      if (a.orderBy) items = applyOrderBy(items, a.orderBy);
      if (a.skip) items = items.slice(a.skip);
      if (a.take) items = items.slice(0, a.take);
      return items.map((i) => applySelect(applyInclude(i, a.include), a.select));
    },
    update: async (args: any) => {
      const a = argsOrEmpty(args);
      const idx = store.users.findIndex((u) => u.id === a.where?.id);
      if (idx === -1) return null;
      store.users[idx] = { ...store.users[idx], ...a.data, updatedAt: new Date() };
      saveStore(store);
      return applySelect(applyInclude(store.users[idx], a.include), a.select);
    },
    delete: async (args: any) => {
      const a = argsOrEmpty(args);
      const idx = store.users.findIndex((u) => u.id === a.where?.id);
      if (idx === -1) return null;
      const removed = store.users.splice(idx, 1)[0];
      saveStore(store);
      return removed;
    },
    count: async (args: any) => {
      const a = argsOrEmpty(args);
      let items = [...store.users];
      if (a.where) items = applyWhere(items, a.where);
      return items.length;
    },
  },
  project: {
    create: async (args: any) => {
      const a = argsOrEmpty(args);
      const data = applyDefaults("project", a.data || {});
      const id = cuid();
      const project = { id, ...data, createdAt: new Date(), updatedAt: new Date() };
      store.projects.push(project);
      saveStore(store);
      return project;
    },
    findFirst: async (args: any) => {
      const a = argsOrEmpty(args);
      let items = [...store.projects];
      if (a.where) items = applyWhere(items, a.where);
      if (a.orderBy) items = applyOrderBy(items, a.orderBy);
      const item = items[0];
      if (!item) return null;
      return applySelect(applyInclude(item, a.include), a.select);
    },
    findMany: async (args: any) => {
      const a = argsOrEmpty(args);
      let items = [...store.projects];
      if (a.where) items = applyWhere(items, a.where);
      if (a.orderBy) items = applyOrderBy(items, a.orderBy);
      if (a.skip) items = items.slice(a.skip);
      if (a.take) items = items.slice(0, a.take);
      return items.map((i) => applySelect(applyInclude(i, a.include), a.select));
    },
    update: async (args: any) => {
      const a = argsOrEmpty(args);
      const idx = store.projects.findIndex((p) => p.id === a.where?.id);
      if (idx === -1) return null;
      store.projects[idx] = { ...store.projects[idx], ...a.data, updatedAt: new Date() };
      saveStore(store);
      return applySelect(applyInclude(store.projects[idx], a.include), a.select);
    },
    delete: async (args: any) => {
      const a = argsOrEmpty(args);
      const idx = store.projects.findIndex((p) => p.id === a.where?.id);
      if (idx === -1) return null;
      const removed = store.projects.splice(idx, 1)[0];
      saveStore(store);
      return removed;
    },
    count: async (args: any) => {
      const a = argsOrEmpty(args);
      let items = [...store.projects];
      if (a.where) items = applyWhere(items, a.where);
      return items.length;
    },
  },
  projectFile: {
    create: async (args: any) => {
      const a = argsOrEmpty(args);
      const data = applyDefaults("projectFile", a.data || {});
      enforceUnique("projectFile", data);
      const id = cuid();
      const file = { id, ...data, createdAt: new Date(), updatedAt: new Date() };
      store.projectFiles.push(file);
      saveStore(store);
      return file;
    },
    findFirst: async (args: any) => {
      const a = argsOrEmpty(args);
      let items = [...store.projectFiles];
      if (a.where) items = applyWhere(items, a.where);
      if (a.orderBy) items = applyOrderBy(items, a.orderBy);
      const item = items[0];
      if (!item) return null;
      return applySelect(applyInclude(item, a.include), a.select);
    },
    findMany: async (args: any) => {
      const a = argsOrEmpty(args);
      let items = [...store.projectFiles];
      if (a.where) items = applyWhere(items, a.where);
      if (a.orderBy) items = applyOrderBy(items, a.orderBy);
      if (a.skip) items = items.slice(a.skip);
      if (a.take) items = items.slice(0, a.take);
      return items.map((i) => applySelect(applyInclude(i, a.include), a.select));
    },
    update: async (args: any) => {
      const a = argsOrEmpty(args);
      const idx = store.projectFiles.findIndex((f) => f.id === a.where?.id);
      if (idx === -1) return null;
      store.projectFiles[idx] = { ...store.projectFiles[idx], ...a.data, updatedAt: new Date() };
      saveStore(store);
      return applySelect(applyInclude(store.projectFiles[idx], a.include), a.select);
    },
    delete: async (args: any) => {
      const a = argsOrEmpty(args);
      const idx = store.projectFiles.findIndex((f) => f.id === a.where?.id);
      if (idx === -1) return null;
      const removed = store.projectFiles.splice(idx, 1)[0];
      saveStore(store);
      return removed;
    },
    count: async (args: any) => {
      const a = argsOrEmpty(args);
      let items = [...store.projectFiles];
      if (a.where) items = applyWhere(items, a.where);
      return items.length;
    },
  },
  aIActivity: {
    create: async (args: any) => {
      const id = cuid();
      const activity = { id, ...args.data, createdAt: new Date() };
      store.aiActivities.push(activity);
      saveStore(store);
      return activity;
    },
    findFirst: async (args: any) => {
      let items = [...store.aiActivities];
      if (args.where) items = applyWhere(items, args.where);
      if (args.orderBy) items = applyOrderBy(items, args.orderBy);
      const item = items[0];
      if (!item) return null;
      return applySelect(applyInclude(item, args.include), args.select);
    },
    findMany: async (args: any) => {
      let items = [...store.aiActivities];
      if (args.where) items = applyWhere(items, args.where);
      if (args.orderBy) items = applyOrderBy(items, args.orderBy);
      if (args.skip) items = items.slice(args.skip);
      if (args.take) items = items.slice(0, args.take);
      return items.map((i) => applySelect(applyInclude(i, args.include), args.select));
    },
    update: async (args: any) => {
      const idx = store.aiActivities.findIndex((a) => a.id === args.where.id);
      if (idx === -1) return null;
      store.aiActivities[idx] = { ...store.aiActivities[idx], ...args.data };
      saveStore(store);
      return applySelect(applyInclude(store.aiActivities[idx], args.include), args.select);
    },
    count: async (args: any) => {
      let items = [...store.aiActivities];
      if (args.where) items = applyWhere(items, args.where);
      return items.length;
    },
  },
  workspace: {
    create: async (args: any) => {
      const id = cuid();
      const ws = { id, ...args.data, createdAt: new Date(), updatedAt: new Date() };
      store.workspaces.push(ws);
      saveStore(store);
      return ws;
    },
    findFirst: async (args: any) => {
      let items = [...store.workspaces];
      if (args.where) items = applyWhere(items, args.where);
      const item = items[0];
      if (!item) return null;
      return applySelect(applyInclude(item, args.include), args.select);
    },
    findMany: async (args: any) => {
      let items = [...store.workspaces];
      if (args.where) items = applyWhere(items, args.where);
      return items.map((i) => applySelect(applyInclude(i, args.include), args.select));
    },
  },
  projectMember: {
    create: async (args: any) => {
      const id = cuid();
      const m = { id, ...args.data, joinedAt: new Date() };
      store.projectMembers.push(m);
      saveStore(store);
      return m;
    },
    findMany: async (args: any) => {
      let items = [...store.projectMembers];
      if (args.where) items = applyWhere(items, args.where);
      return items.map((i) => applySelect(applyInclude(i, args.include), args.select));
    },
  },
  account: {
    create: async (args: any) => {
      const id = cuid();
      const acc = { id, ...args.data };
      store.accounts.push(acc);
      saveStore(store);
      return acc;
    },
    findMany: async (args: any) => {
      let items = [...store.accounts];
      if (args.where) items = applyWhere(items, args.where);
      return items;
    },
  },
  session: {
    create: async (args: any) => {
      const id = cuid();
      const s = { id, ...args.data };
      store.sessions.push(s);
      saveStore(store);
      return s;
    },
    findUnique: async (args: any) => {
      return store.sessions.find((s) => s.sessionToken === args.where.sessionToken) || null;
    },
    delete: async (args: any) => {
      const idx = store.sessions.findIndex((s) => s.sessionToken === args.where.sessionToken);
      if (idx === -1) return null;
      return store.sessions.splice(idx, 1)[0];
    },
  },
  verificationToken: {
    create: async (args: any) => {
      const vt = { ...args.data };
      store.verificationTokens.push(vt);
      saveStore(store);
      return vt;
    },
    findFirst: async (args: any) => {
      const items = args?.where
        ? store.verificationTokens.filter((t: any) =>
            Object.entries(args.where).every(([k, v]: any) => t[k] === v)
          )
        : store.verificationTokens;
      return items[0] || null;
    },
    findMany: async (args: any) => {
      let items = [...store.verificationTokens];
      if (args?.where) {
        items = items.filter((t: any) =>
          Object.entries(args.where).every(([k, v]: any) => t[k] === v)
        );
      }
      return items;
    },
    delete: async (args: any) => {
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
    create: async (args: any) => {
      const c = { id: cuid(), createdAt: new Date(), updatedAt: new Date(), ...args.data };
      store.conversations.push(c);
      saveStore(store);
      return c;
    },
    findFirst: async (args: any) => {
      let items = [...store.conversations];
      if (args?.where) items = items.filter((c: any) => Object.entries(args.where).every(([k, v]: any) => c[k] === v));
      const item = items[0];
      if (!item) return null;
      return applySelect(applyInclude(item, args?.include), args?.select);
    },
    findMany: async (args: any) => {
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
    update: async (args: any) => {
      const idx = store.conversations.findIndex((c: any) => c.id === args.where.id);
      if (idx === -1) return null;
      store.conversations[idx] = { ...store.conversations[idx], ...args.data, updatedAt: new Date() };
      saveStore(store);
      return applySelect(applyInclude(store.conversations[idx], args?.include), args?.select);
    },
  },
  chatMessage: {
    create: async (args: any) => {
      const m = { id: cuid(), createdAt: new Date(), ...args.data };
      store.chatMessages.push(m);
      saveStore(store);
      return m;
    },
    findMany: async (args: any) => {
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
    count: async (args: any) => {
      let items = [...store.chatMessages];
      if (args?.where) items = items.filter((m: any) => Object.entries(args.where).every(([k, v]: any) => m[k] === v));
      return items.length;
    },
  },
  auditLog: {
    create: async (args: any) => {
      const entry = { id: cuid(), createdAt: new Date(), ...args.data };
      store.auditLogs.push(entry);
      saveStore(store);
      return entry;
    },
    findMany: async (args: any) => {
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
    count: async (args: any) => {
      let items = [...store.auditLogs];
      if (args?.where) items = items.filter((l: any) => Object.entries(args.where).every(([k, v]: any) => l[k] === v));
      return items.length;
    },
  },
  workspaceMember: {
    create: async (args: any) => {
      const id = cuid();
      const m = { id, ...args.data, joinedAt: new Date() };
      store.workspaceMembers.push(m);
      saveStore(store);
      return m;
    },
    findMany: async (args: any) => {
      let items = [...store.workspaceMembers];
      if (args?.where) items = items.filter((m: any) => Object.entries(args.where).every(([k, v]: any) => m[k] === v));
      return items.map((i: any) => applySelect(applyInclude(i, args?.include), args?.select));
    },
    count: async (args: any) => {
      let items = [...store.workspaceMembers];
      if (args?.where) items = items.filter((m: any) => Object.entries(args.where).every(([k, v]: any) => m[k] === v));
      return items.length;
    },
  },
  terminalSession: {
    create: async (args: any) => {
      const id = cuid();
      const s = { id, ...args.data, createdAt: new Date(), updatedAt: new Date(), lastActivity: new Date() };
      store.terminalSessions.push(s);
      saveStore(store);
      return s;
    },
    findMany: async (args: any) => {
      let items = [...store.terminalSessions];
      if (args?.where) items = items.filter((s: any) => Object.entries(args.where).every(([k, v]: any) => s[k] === v));
      return items.map((i: any) => applySelect(applyInclude(i, args?.include), args?.select));
    },
    findFirst: async (args: any) => {
      let items = [...store.terminalSessions];
      if (args?.where) items = items.filter((s: any) => Object.entries(args.where).every(([k, v]: any) => s[k] === v));
      return items[0] || null;
    },
    update: async (args: any) => {
      const idx = store.terminalSessions.findIndex((s: any) => s.id === args.where.id);
      if (idx === -1) return null;
      store.terminalSessions[idx] = { ...store.terminalSessions[idx], ...args.data, updatedAt: new Date() };
      saveStore(store);
      return store.terminalSessions[idx];
    },
    count: async (args: any) => {
      let items = [...store.terminalSessions];
      if (args?.where) items = items.filter((s: any) => Object.entries(args.where).every(([k, v]: any) => s[k] === v));
      return items.length;
    },
  },
  projectInvite: {
    create: async (args: any) => {
      const id = cuid();
      const inv = { id, ...args.data, createdAt: new Date() };
      store.projectInvites.push(inv);
      saveStore(store);
      return inv;
    },
    findFirst: async (args: any) => {
      let items = [...store.projectInvites];
      if (args?.where) items = items.filter((i: any) => Object.entries(args.where).every(([k, v]: any) => i[k] === v));
      return items[0] || null;
    },
    findMany: async (args: any) => {
      let items = [...store.projectInvites];
      if (args?.where) items = items.filter((i: any) => Object.entries(args.where).every(([k, v]: any) => i[k] === v));
      return items.map((i: any) => applySelect(applyInclude(i, args?.include), args?.select));
    },
    update: async (args: any) => {
      const idx = store.projectInvites.findIndex((i: any) => i.id === args.where.id);
      if (idx === -1) return null;
      store.projectInvites[idx] = { ...store.projectInvites[idx], ...args.data };
      saveStore(store);
      return store.projectInvites[idx];
    },
    count: async (args: any) => {
      let items = [...store.projectInvites];
      if (args?.where) items = items.filter((i: any) => Object.entries(args.where).every(([k, v]: any) => i[k] === v));
      return items.length;
    },
  },
  setting: {
    create: async (args: any) => {
      const id = cuid();
      const s = { id, ...args.data, updatedAt: new Date() };
      store.settings.push(s);
      saveStore(store);
      return s;
    },
    findFirst: async (args: any) => {
      let items = [...store.settings];
      if (args?.where) items = items.filter((s: any) => Object.entries(args.where).every(([k, v]: any) => s[k] === v));
      return items[0] || null;
    },
    findMany: async (args: any) => {
      let items = [...store.settings];
      if (args?.where) items = items.filter((s: any) => Object.entries(args.where).every(([k, v]: any) => s[k] === v));
      return items.map((i: any) => applySelect(applyInclude(i, args?.include), args?.select));
    },
    update: async (args: any) => {
      const idx = store.settings.findIndex((s: any) => s.id === args.where.id);
      if (idx === -1) return null;
      store.settings[idx] = { ...store.settings[idx], ...args.data, updatedAt: new Date() };
      saveStore(store);
      return store.settings[idx];
    },
    upsert: async (args: any) => {
      const existing = store.settings.find((s: any) =>
        Object.entries(args.where || {}).every(([k, v]: any) => s[k] === v),
      );
      if (existing) {
        Object.assign(existing, args.update, { updatedAt: new Date() });
        saveStore(store);
        return existing;
      }
      const s = { id: cuid(), ...args.create, updatedAt: new Date() };
      store.settings.push(s);
      saveStore(store);
      return s;
    },
    count: async (args: any) => {
      let items = [...store.settings];
      if (args?.where) items = items.filter((s: any) => Object.entries(args.where).every(([k, v]: any) => s[k] === v));
      return items.length;
    },
  },
  idempotencyKey: {
    create: async (args: any) => {
      const id = cuid();
      const k = { id, ...args.data, createdAt: new Date() };
      store.idempotencyKeys.push(k);
      saveStore(store);
      return k;
    },
    findFirst: async (args: any) => {
      let items = [...store.idempotencyKeys];
      if (args?.where) items = items.filter((k: any) => Object.entries(args.where).every(([k2, v]: any) => k[k2] === v));
      return items[0] || null;
    },
    findMany: async (args: any) => {
      let items = [...store.idempotencyKeys];
      if (args?.where) items = items.filter((k: any) => Object.entries(args.where).every(([k2, v]: any) => k[k2] === v));
      return items.map((i: any) => applySelect(applyInclude(i, args?.include), args?.select));
    },
    count: async (args: any) => {
      let items = [...store.idempotencyKeys];
      if (args?.where) items = items.filter((k: any) => Object.entries(args.where).every(([k2, v]: any) => k[k2] === v));
      return items.length;
    },
  },
  kiloSession: {
    create: async (args: any) => {
      const id = cuid();
      const s = { id, ...args.data, createdAt: new Date(), updatedAt: new Date(), lastActivityAt: new Date() };
      store.kiloSessions.push(s);
      saveStore(store);
      return s;
    },
    findFirst: async (args: any) => {
      let items = [...store.kiloSessions];
      if (args?.where) items = items.filter((s: any) => Object.entries(args.where).every(([k, v]: any) => s[k] === v));
      return items[0] || null;
    },
    findMany: async (args: any) => {
      let items = [...store.kiloSessions];
      if (args?.where) items = items.filter((s: any) => Object.entries(args.where).every(([k, v]: any) => s[k] === v));
      return items.map((i: any) => applySelect(applyInclude(i, args?.include), args?.select));
    },
    update: async (args: any) => {
      const idx = store.kiloSessions.findIndex((s: any) => s.id === args.where.id);
      if (idx === -1) return null;
      store.kiloSessions[idx] = { ...store.kiloSessions[idx], ...args.data, updatedAt: new Date() };
      saveStore(store);
      return store.kiloSessions[idx];
    },
    count: async (args: any) => {
      let items = [...store.kiloSessions];
      if (args?.where) items = items.filter((s: any) => Object.entries(args.where).every(([k, v]: any) => s[k] === v));
      return items.length;
    },
  },
  kiloSessionMessage: {
    create: async (args: any) => {
      const id = cuid();
      const m = { id, ...args.data, createdAt: new Date() };
      store.kiloSessionMessages.push(m);
      saveStore(store);
      return m;
    },
    findMany: async (args: any) => {
      let items = [...store.kiloSessionMessages];
      if (args?.where) items = items.filter((m: any) => Object.entries(args.where).every(([k, v]: any) => m[k] === v));
      return items.map((i: any) => applySelect(applyInclude(i, args?.include), args?.select));
    },
    count: async (args: any) => {
      let items = [...store.kiloSessionMessages];
      if (args?.where) items = items.filter((m: any) => Object.entries(args.where).every(([k, v]: any) => m[k] === v));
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
  workspaceMember: mockTx.workspaceMember,
  projectMember: mockTx.projectMember,
  account: mockTx.account,
  session: mockTx.session,
  verificationToken: mockTx.verificationToken,
  projectInvite: mockTx.projectInvite,
  setting: mockTx.setting,
  idempotencyKey: mockTx.idempotencyKey,
  auditLog: mockTx.auditLog,
  conversation: mockTx.conversation,
  chatMessage: mockTx.chatMessage,
  kiloSession: mockTx.kiloSession,
  kiloSessionMessage: mockTx.kiloSessionMessage,
  terminalSession: mockTx.terminalSession,
  $disconnect: async () => {},
  $connect: async () => {},
  $queryRaw: async () => [],
  $queryRawUnsafe: async () => [],
  $executeRaw: async () => 0,
  $executeRawUnsafe: async () => 0,
  $transaction: async <T>(fn: (tx: typeof mockTx) => Promise<T>): Promise<T> => {
    // Snapshot the store before the transaction for rollback on failure.
    const snapshot = JSON.parse(JSON.stringify(store));
    try {
      const result = await fn(mockTx);
      saveStore(store);
      return result;
    } catch (e) {
      // Rollback: restore the pre-transaction store state.
      Object.assign(store, snapshot);
      saveStore(store);
      throw e;
    }
  },
};

export default prisma;
