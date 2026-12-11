import type { ConnectionConfig } from '../types'

export interface ProfileConfig extends ConnectionConfig {
  id?: string
  name?: string
}

export interface SavedConnection extends ProfileConfig {
  id: string
  name: string
  label: string
}

export function configOf(connection: ConnectionConfig): ConnectionConfig {
  // The per-connection AI write opt-in travels with the profile in both forms
  // and is only ever sent when explicitly true. Fields not listed here (such
  // as the removed agentRole) are dropped from saved profiles.
  const agent = connection.agentWrite === true ? { agentWrite: true } : {}
  if (connection.connectionString) return { connectionString: connection.connectionString, ...agent }
  const { host, port, database, user, password, ssl } = connection
  return { host, port, database, user, password, ssl, ...agent }
}

/** Settings → AI agent → Dynamic connections: the agent supplies host, port
 * and database; user and password stay here (stored with the encrypted
 * connection profiles, never sent to the agent). */
export interface DynamicConnections {
  enabled: boolean
  /** Lower-case host names the agent may connect to; empty means none. */
  hosts: string[]
  /** Used when the agent passes no database. */
  database: string
  user: string
  password: string
  ssl: boolean
  agentWrite: boolean
}

export const DEFAULT_DYNAMIC: DynamicConnections = {
  enabled: false, hosts: [], database: '', user: '', password: '', ssl: false, agentWrite: false,
}

const text = (value: unknown, max = 1024): string => (typeof value === 'string' ? value.slice(0, max) : '')

/** Split a free-text host list (commas, spaces or new lines). */
export function parseHosts(value: string): string[] {
  return [...new Set(value.split(/[\s,]+/).map((host) => host.trim().toLowerCase()).filter(Boolean))].slice(0, 100)
}

export function sanitizeDynamic(value: unknown): DynamicConnections {
  if (!value || typeof value !== 'object') return { ...DEFAULT_DYNAMIC, hosts: [] }
  const v = value as Record<string, unknown>
  return {
    enabled: v.enabled === true,
    hosts: Array.isArray(v.hosts) ? parseHosts(v.hosts.filter((h) => typeof h === 'string').join(' ')) : [],
    database: text(v.database).trim(),
    user: text(v.user).trim(),
    password: text(v.password, 65536),
    ssl: v.ssl === true,
    agentWrite: v.agentWrite === true,
  }
}

/**
 * The connection the agent asked for, joined with the stored credentials, or
 * an error the agent can act on. The host must be allowed exactly (case-
 * insensitive): the stored password must never reach a host the user did not
 * list.
 */
export function dynamicTarget(settings: DynamicConnections, args: Record<string, unknown>): ConnectionConfig {
  if (!settings.enabled) {
    throw new Error('Dynamic connections are off. The user can enable them in pgDEV: Settings → AI agent → Dynamic connections.')
  }
  const host = text(args.host).trim().toLowerCase()
  if (!host) throw new Error('"host" is required.')
  const port = args.port
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('"port" must be an integer from 1 to 65535.')
  }
  if (!settings.hosts.includes(host)) {
    throw new Error(settings.hosts.length
      ? `Host "${host}" is not allowed. Allowed hosts: ${settings.hosts.join(', ')}.`
      : 'No hosts are allowed. The user can add them in pgDEV: Settings → AI agent → Dynamic connections.')
  }
  const database = text(args.database).trim() || settings.database
  if (!database) throw new Error('"database" is required: no default database is set in pgDEV.')
  if (!settings.user) throw new Error('No user is set for dynamic connections in pgDEV.')
  return {
    host, port, database, user: settings.user, password: settings.password, ssl: settings.ssl,
    ...(settings.agentWrite ? { agentWrite: true } : {}),
  }
}

export function profileName(name: string | undefined, fallback: string): string {
  return name?.trim() || fallback
}

export function duplicateName(saved: SavedConnection[], name: string, id?: string): boolean {
  return saved.some((entry) => entry.id !== id && entry.name.trim().toLowerCase() === name.trim().toLowerCase())
}

export function migrateProfiles(entries: (ConnectionConfig & { label: string; id?: unknown; name?: unknown })[]): SavedConnection[] {
  const saved: SavedConnection[] = []
  for (const entry of entries) {
    const base = profileName(typeof entry.name === 'string' ? entry.name : undefined, entry.label)
    let name = base
    for (let suffix = 2; duplicateName(saved, name); suffix++) name = `${base} (${suffix})`
    const id = typeof entry.id === 'string' && entry.id && !saved.some((item) => item.id === entry.id)
      ? entry.id : crypto.randomUUID()
    saved.push({ ...configOf(entry), label: entry.label, id, name })
  }
  return saved
}
