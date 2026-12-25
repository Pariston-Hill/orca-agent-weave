// Local-only, read-only discovery shared by native and transcript sources.
// Keep the sqlite dependency lazy: unsupported runtimes still show public events.
import { createRequire } from 'node:module'
import { closeSync, lstatSync, openSync, readSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix, win32 } from 'node:path'

const require = createRequire(import.meta.url)
let language = 'zh'
export function setJournalLocale(value) { language = value === 'en' ? 'en' : 'zh' }
export function localized(zh, en) { return language === 'en' ? en : zh }

export function resolveOrcaHome(platform, env, home) {
  const windows = platform === 'win32'
  const path = windows ? win32 : posix
  const local = value => typeof value === 'string' && !/[\u0000-\u001f]/.test(value)
    && !/^[\\/]{2}/.test(value) && !value.split(/[\\/]/).includes('..')
    && (windows ? /^[a-z]:[\\/]/i.test(value) : path.isAbsolute(value))
  let base
  if (windows) {
    base = env.APPDATA || (local(home) && path.join(home,'AppData','Roaming'))
  } else if (platform === 'darwin') {
    base = local(home) && path.join(home,'Library','Application Support')
  } else if (platform === 'linux') {
    base = env.XDG_CONFIG_HOME || (local(home) && path.join(home,'.config'))
  }
  return local(base) ? path.join(base,'Orca') : null
}
export function orcaHome() {
  try { return resolveOrcaHome(process.platform, process.env, homedir()) } catch { return null }
}

function childFile(base, parts) {
  if (!base || !lstatSync(base).isDirectory()) return null
  let current = base
  for (let i=0;i<parts.length;i++) {
    const part = parts[i]
    if (typeof part!=='string' || !/^[a-z\d_-][a-z\d._-]{0,128}$/i.test(part)) return null
    current = join(current,part)
    const st = lstatSync(current)
    if (i === parts.length-1 ? !st.isFile() : !st.isDirectory()) return null
  }
  return current
}
function readBytes(path, count) {
  const fd = openSync(path,'r')
  try {
    const buf = Buffer.alloc(count)
    const size = readSync(fd,buf,0,count,0)
    return buf.subarray(0,size)
  } finally { closeSync(fd) }
}
export function activeProfile() {
  const home = orcaHome()
  if (!home) return null
  try {
    const path = childFile(home,['orca-profile-index.json'])
    if (!path) return null
    const raw = readBytes(path, 65537)
    if (raw.length > 65536) return null
    const id = JSON.parse(raw.toString('utf8')).activeProfileId
    return typeof id==='string' && /^[\w-]{1,128}$/.test(id) ? id : null
  } catch (err) {
    // Older single-profile installs have no index. A corrupt index must never
    // cause a switch to a different profile.
    return err?.code==='ENOENT' ? 'local-default' : null
  }
}

export function readLocal(parts, fallback, fn) {
  let db
  try {
    const home = orcaHome()
    const file = childFile(home,parts)
    if (!file) return fallback
    const bytes = readBytes(file,20)
    if (bytes.length !== 20 || bytes.toString('ascii',0,16) !== 'SQLite format 3\0') return fallback
    // Even a read-only sqlite open can create missing WAL sidecars. A live
    // writer owns both files. If either is absent, don't open a WAL database.
    const wal = bytes[18]===2 || bytes[19]===2
    for (const suffix of ['-wal','-shm','-journal']) {
      try {
        if (!lstatSync(file+suffix).isFile()) return fallback
      } catch (err) {
        if (err.code!=='ENOENT' || (wal && suffix!=='-journal')) return fallback
      }
    }
    const {DatabaseSync} = require('node:sqlite')
    db = new DatabaseSync(file,{readOnly:true,allowExtension:false,timeout:10})
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA busy_timeout=10; BEGIN')
    return fn(db, home)
  } catch { return fallback }
  finally { try { db?.close() } catch {} }
}
