import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync, readFileSync, readdirSync} from 'node:fs'

const root=new URL('../',import.meta.url)
const bytes=path=>readFileSync(new URL(path,root))
const text=path=>bytes(path).toString('utf8')
const meta=JSON.parse(text('orca-plugin.json'))

test('manifest, license, local assets and bilingual documentation agree',()=>{
  assert.equal(meta.manifestVersion,2)
  assert.equal(meta.id,'agent-weave')
  assert.equal(meta.name,'Agent Weave · 协作织流')
  assert.equal(meta.contributes.panels[0].title,meta.name)
  assert.equal(meta.contributes.panels[0].id,'weave')
  assert.match(text('README.md'),/Agent Weave/)
  assert.match(text('README.zh-CN.md'),/协作织流/)
  assert.equal(meta.license,'MIT')
  assert.match(text('LICENSE'),/^MIT License/)
  assert.match(meta.version,/^\d+\.\d+\.\d+$/)
  assert(text('CHANGELOG.md').includes('## '+meta.version))
  assert.equal(meta.repository,meta.author.url+'/orca-agent-weave')
  assert.equal(meta.contributes.panels.length,1)
  for(const file of ['README.md','README.zh-CN.md','CONTRIBUTING.md','PRIVACY.md']){
    for(const m of text(file).matchAll(/\]\(([^)#]+)(?:#[^)]+)?\)/g)){
      if(!m[1].startsWith('https://'))assert(existsSync(new URL(m[1],root)),m[1])
    }
  }
  const images=[meta.icon,meta.cover.path,...meta.screenshots.map(s=>s.path)]
  assert(meta.cover.alt&&meta.screenshots.every(s=>s.alt))
  assert(meta.screenshots.length<=6)
  let total=0
  for(const [i,file] of images.entries()){
    const png=bytes(file)
    assert.equal(png.readUInt32BE(0),0x89504e47)
    const w=png.readUInt32BE(16),h=png.readUInt32BE(20)
    if(i===0)assert(w===h&&w>=128)
    else if(i===1)assert(w>=800&&h>=500)
    else assert(w>=1280&&h>=800)
    assert(png.length<=[256,1024,1536][Math.min(i,2)]*1024)
    for(let j=8;j+12<=png.length;j+=12+png.readUInt32BE(j)){
      const tag=png.toString('ascii',j+4,j+8)
      assert(!['acTL','eXIf','tEXt','zTXt','iTXt'].includes(tag),file+' includes '+tag)
    }
    total+=png.length
  }
  assert(total<=8*1024*1024)
})

test('runtime modules use only local imports and the documented read APIs',()=>{
  assert.deepEqual(meta.capabilities.map(x=>x.kind).sort(),['agent:read','workspace:read'])
  const modules=['','current/'].flatMap(dir=>readdirSync(new URL(dir,root))
    .filter(file=>file.endsWith('.mjs')).map(file=>dir+file))
  const runtime=modules.map(text).join('\n')
  const ui=text(meta.contributes.panels[0].entry)
  const allowed=['node:crypto','node:path','node:os','node:module','node:fs','node:sqlite']
  for(const file of modules){
    for(const [,name] of text(file).matchAll(/(?:from\s*|require\()['"]([^'"]+)['"]/g)){
      if(name.startsWith('.')){
        const dest=new URL(name,new URL(file,root))
        assert(dest.href.startsWith(root.href)&&existsSync(dest),name)
      }else assert(allowed.includes(name),name)
    }
  }
  assert.doesNotMatch(runtime+ui,/\b(?:fetch|WebSocket|XMLHttpRequest|sendBeacon|execFile|spawn|eval)\s*\(/)
  // Each view has one writer for its own reduced graph.
  assert.match(text('current/rail.mjs'),/join\(base\(\),'rails-v1',scope\+'\.json'\)/)
  for(const file of modules.filter(f=>!['phase-state.mjs','current/rail.mjs'].includes(f))){
    assert.doesNotMatch(text(file),/\b(?:writeFileSync|renameSync|unlinkSync|mkdirSync)\s*\(/)
  }
  assert.doesNotMatch(ui,/\bwriteFileSync\s*\(/)
  const graphs=text('phase-state.mjs')
  assert.match(graphs,/dir=join\(base,folder\)/)
  assert.deepEqual([...graphs.matchAll(/projection\('([^']+)',workspace/g)].map(m=>m[1]).sort(),['status-v2','task-v1'])
  assert.doesNotMatch(ui,/<(?:script|img|iframe|link)\b[^>]+(?:src|href)=|\.innerHTML\s*=/i)
  const methods=Array.from((runtime+ui).matchAll(/\bcall\(['"]([a-zA-Z.]+)['"]/g),m=>m[1])
  assert.deepEqual([...new Set(methods)].sort(),['agents.list','workspace.list','workspace.readContext'])
  assert.match(runtime,/readOnly:\s*true/)
})
