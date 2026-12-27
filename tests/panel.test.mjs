import vm from 'node:vm'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

const file=fs.readFileSync(new URL('../panel.html',import.meta.url),'utf8')
const html=file.split('<script>')[1].split('</script>')[0]
// Run the production script with an isolated DOM and deterministic polling.
class E{
  constructor(name){
    this.name=name;this.children=[];this.events={};this.style={setProperty(k,v){this[k]=v}};this.dataset={};this.offsetHeight=88;this.clientWidth=320;this.clientHeight=480;this.scrollTop=0;this.offsetTop=0;this.isConnected=true;this.hidden=false
  }
  append(...c){this.children.push(...c);this.children.forEach((ch,i)=>{if(typeof ch==='object'){ch.parent=this;ch.offsetTop=i*88}})}
  appendChild(child){this.append(child);return child}
  remove(){const i=this.parent.children.indexOf(this);if(i!==-1)this.parent.children.splice(i,1)}
  querySelector(s){return this.children.find(c=>c.name===s)}
  focus(){}
  setAttribute(k,v){this[k]=v}
  addEventListener(k,v){this.events[k]=v}
  insertBefore(c,p){if(c.parent===this)c.remove();const i=this.children.indexOf(p);c.parent=this;if(i===-1)this.children.push(c);else this.children.splice(i,0,c)}
  replaceChildren(...c){this.children=[];this.append(...c)}
  get offsetLeft(){return 32+Number(this.parent?.parent?.style['--lane']||0)*48}
  get scrollHeight(){return 1000}
  get selectedOptions(){return this.children.filter(c=>c.value===this.value)}
}
function panel(language){
  const dom={}
  const $=s=>dom[s]??=new E(s)
  const doc=Object.assign(new E('document'),{
    documentElement:{},querySelector:$,createElement:s=>new E(s),
    createElementNS:(ns,s)=>Object.assign(new E(s),{namespaceURI:ns})
  })
  let timeout,running=0,maxRunning=0,workspaceCb,statusCb,delay
  const calls=[]
  const mock={context:{workspaceId:'first'},focus:{selected:false,workspaceKey:null},scenario:{sessions:[]}}
  function emitContext(context){
    mock.context=context
    workspaceCb({context})
  }
  const orca={
    on:(event,cb)=>{if(event==='workspace.changed')workspaceCb=cb;else if(event==='agent.status.changed')statusCb=cb},
    host:{call:async()=>mock.context},
    plugin:{request:async(name,input)=>{
      calls.push(input)
      running++
      maxRunning=Math.max(running,maxRunning)
      try{
        if(name!=='snapshot')throw Error('Unexpected request: '+name)
        return await (input.focusOnly?mock.focus:mock.scenario)
      }finally{running--}
    }}
  }
  const context={
    document:doc,window:{orca},orca,navigator:{language},
    Option:class{constructor(text,value){this.textContent=text;this.value=value}},
    ResizeObserver:class{observe(){}},
    setTimeout:(cb,ms)=>{timeout=cb;delay=ms;return 1},clearTimeout:()=>{timeout=null}
  }
  vm.runInNewContext(html,context)
  return {
    $,doc,mock,calls,signal:e=>statusCb(e),get delay(){return delay},get maxRunning(){return maxRunning},
    tick:async()=>{const cb=timeout;timeout=null;await cb()},
    workspace:id=>emitContext({workspaceId:id}),emitContext,
    click:id=>$(id).events.click(),
    hide:hidden=>{doc.hidden=hidden;doc.events.visibilitychange()}
  }
}

const ss=[{id:'a',title:'title',agent:'codex'},{id:'b',title:'title2',agent:'gemini'}]
const label=n=>typeof n==='string'?n:[n.textContent,...(n.children||[]).map(label)].filter(Boolean).join('')

test('Basic defaults to API only, locale is reversible and consent requires positive action',async()=>{
  const {$,doc,calls,click,tick,workspace}=panel('fr-CA')
  assert.equal(doc.documentElement.lang,'en')
  assert.equal(doc.title,'Agent Weave')
  assert.equal($('h1').textContent,'Agent Weave')
  assert.equal($('#mode-toggle').disabled,true)
  await tick()
  assert.deepEqual({...calls.at(-1)},{workspaceId:'first',locale:'en',detailed:false})
  assert.equal($('#mode-toggle').disabled,false)
  assert.match($('#mode-label').textContent,/API only/)
  assert.equal($('#permission').hidden,true)
  click('#mode-toggle')
  assert.equal($('#permission').hidden,false)
  assert.match($('#explanation').textContent,/Orca database/)
  assert.match($('#explanation').textContent,/Codex and Claude/)
  assert.match($('#explanation').textContent,/never uploads/)
  assert.equal($('#mode-toggle')['aria-expanded'],'true')
  await tick()
  assert.equal(calls.at(-1).detailed,false)
  click('#cancel')
  assert.equal($('#permission').hidden,true)
  click('#allow') // Stale click after cancellation must have no effect.
  await tick()
  assert.equal(calls.at(-1).detailed,false)
  click('#language')
  await tick()
  assert.equal(doc.documentElement.lang,'zh-CN')
  assert.equal(doc.title,'协作织流')
  assert.equal($('h1').textContent,'协作织流')
  assert.equal($('#session').title,'自动跟随')
  assert.equal(calls.at(-1).locale,'zh')
  click('#mode-toggle')
  assert.match($('#explanation').textContent,/不上传/)
  doc.events.keydown({key:'Escape',preventDefault(){}})
  assert.equal($('#permission').hidden,true)
  click('#mode-toggle')
  workspace(null)
  assert.equal($('#permission').hidden,true)
  assert.equal($('#mode-toggle').disabled,true)
  click('#allow')
  workspace('second')
  click('#language')
  await tick()
  assert.deepEqual({...calls.at(-1)},{workspaceId:'second',locale:'en',detailed:false})
})

test('Detailed data is forgotten immediately on opt-out, including late responses and session titles',async()=>{
  const {$,mock,calls,click,tick,hide}=panel('zh-TW')
  await tick()
  assert.equal(calls.at(-1).locale,'zh')
  click('#mode-toggle')
  click('#allow')
  assert.equal($('#permission').hidden,true)
  mock.scenario={
    sessions:[{id:'a/1',agent:'codex',title:'历史 · private'}],
    notice:'private',selectedId:'a/1',
    root:{id:'turn',agent:'codex',task:'private',state:'done',summary:'done'}
  }
  await tick()
  assert.equal(calls.at(-1).detailed,true)
  const picker=$('#session')
  picker.value='a/1'
  picker.events.change()
  await tick()
  assert.equal(calls.at(-1).sessionId,'a/1')
  assert.match(label($('#rows')),/private/)
  assert.match(picker.title,/private/)
  const previous=mock.scenario
  let resolve
  mock.scenario=new Promise(r=>resolve=r)
  const late=tick()
  click('#mode-toggle')
  assert.equal($('#rows').children.length,0)
  assert.equal($('#rails').children.length,0)
  assert.equal($('#notice').textContent,'')
  assert.equal(picker.children.length,1)
  assert.doesNotMatch(picker.title,/private/)
  resolve(previous)
  await late
  assert.equal($('#rows').children.length,0)
  mock.scenario={sessions:[]}
  await tick()
  assert.deepEqual({...calls.at(-1)},{workspaceId:'first',locale:'zh',detailed:false})
  click('#mode-toggle')
  click('#allow')
  mock.scenario=previous
  await tick()
  assert.equal(calls.at(-1).detailed,true)
  hide(true)
  assert.equal($('#rows').children.length,0)
  assert.equal(picker.children.length,1)
  hide(false)
  mock.scenario={sessions:[]}
  await tick()
  assert.equal(calls.at(-1).detailed,false)
})

const sampleTask=(id,task)=>({
  sessions:[{id,agent:'codex',title:task}],selectedId:id,
  root:{id,agent:'codex',task,state:'working'}
})

test('A redacted panel context resolves the worker key before loading a task',async()=>{
  const {$,mock,calls,tick}=panel('en-US')
  mock.context={}
  mock.focus={selected:true,workspaceKey:'opaque:abc'}
  mock.scenario=sampleTask('a','Check route')
  await tick()
  assert.deepEqual({...calls[0]},{focusOnly:true})
  assert.deepEqual({...calls.at(-1)},{workspaceId:'opaque:abc',locale:'en',detailed:false})
  assert.match(label($('#rows')),/Check route/)
  assert.equal($('#mode-toggle').disabled,false)
})

test('A selected workspace without any key supports only status and a deselection clears it',async()=>{
  const {$,mock,calls,tick,click,emitContext}=panel('en-US')
  mock.context={}
  mock.focus={selected:true,workspaceKey:null}
  mock.scenario=sampleTask('a','Basic status')
  await tick()
  assert.match(label($('#rows')),/Basic status/)
  assert.equal($('#mode-toggle').disabled,true)
  click('#mode-toggle')
  assert.equal($('#permission').hidden,true)
  click('#allow')
  await tick()
  assert(calls.some(c=>!c.focusOnly&&c.detailed===false))
  assert(!calls.some(c=>c.detailed===true))
  mock.focus={selected:false,workspaceKey:null}
  const before=calls.length
  emitContext({})
  await tick()
  assert.equal($('#rows').children.length,0)
  assert.equal($('#session').children.length,1)
  assert.equal($('#mode-toggle').disabled,true)
  assert(calls.slice(before).every(c=>c.focusOnly))
})

test('Redacted workspace events preserve consent only for the same key and discard late data',async()=>{
  const {$,mock,calls,tick,click,emitContext}=panel('en-US')
  mock.context={}
  mock.focus={selected:true,workspaceKey:'opaque:abc'}
  await tick()
  click('#mode-toggle')
  click('#allow')
  const old=sampleTask('old','Private route')
  mock.scenario=old
  await tick()
  const picker=$('#session')
  picker.value='old'
  picker.events.change()
  await tick()
  assert.equal(calls.at(-1).sessionId,'old')
  emitContext({})
  await tick()
  assert.equal(calls.at(-1).workspaceId,'opaque:abc')
  assert.equal(calls.at(-1).detailed,true)
  assert.equal(calls.at(-1).sessionId,'old')

  let resolve
  const before=calls.length
  mock.scenario=new Promise(r=>resolve=r)
  const late=tick()
  // Let the worker receive the old request before the next workspace event.
  await new Promise(done=>setImmediate(done))
  assert(calls.slice(before).some(c=>c.sessionId==='old'&&c.detailed))
  mock.focus={selected:true,workspaceKey:'opaque:def'}
  emitContext({})
  resolve(sampleTask('old','Late private result'))
  await late
  assert.doesNotMatch(label($('#rows')),/Late private result/)
  mock.scenario=sampleTask('new','New route')
  await tick()
  assert.deepEqual({...calls.at(-1)},{workspaceId:'opaque:def',locale:'en',detailed:false})
  assert.match(label($('#rows')),/New route/)
  assert.doesNotMatch(label($('#rows'))+label(picker),/private/i)
  assert.equal(picker.value,'')
  assert.equal($('#permission').hidden,true)
})

test('A worker change signal recovers after a missed workspace event without a manual refresh',async()=>{
  const {$,mock,calls,tick,click}=panel('en-US')
  mock.context={}
  mock.focus={selected:true,workspaceKey:'opaque:abc'}
  await tick()
  click('#mode-toggle')
  click('#allow')
  mock.scenario=sampleTask('old','Previous project')
  await tick()
  assert.equal(calls.at(-1).detailed,true)
  mock.scenario={workspaceChanged:true}
  await tick()
  assert.equal($('#rows').children.length,0)
  assert.equal($('#session').children.length,1)
  mock.focus={selected:true,workspaceKey:'opaque:def'}
  mock.scenario=sampleTask('new','Current project')
  await tick()
  assert.deepEqual({...calls.at(-1)},{workspaceId:'opaque:def',locale:'en',detailed:false})
  assert.match(label($('#rows')),/Current project/)
})

function svgBadge(row){
  const mark=row.children[0].children[0]
  assert.match(mark.className,/\bbadge\b/)
  assert.equal(mark.name,'span')
  assert.equal(label(mark),'','badges should not display initials')
  assert.equal(mark.children.length,1)
  const [svg]=mark.children
  assert.equal(svg.name,'svg')
  const paths=[]
  function inspect(node){
    assert.equal(node.namespaceURI,'http://www.w3.org/2000/svg')
    assert(!node.innerHTML,'SVG is built from DOM nodes only')
    assert(!['script','image','foreignObject','text'].includes(node.name))
    if(node.name==='path'){
      assert.match(node.d,/^\s*[Mm]/)
      paths.push(node.d)
    }
    node.children.forEach(inspect)
  }
  assert(!mark.innerHTML)
  inspect(svg)
  assert(paths.length>0,'missing glyph for '+mark.dataset.icon)
  return {id:mark.dataset.icon,paths}
}

test('Provider icons follow the current agent and aliases reuse the matching SVG',async()=>{
  const {$,mock,tick}=panel('en-US')
  const providers={
    codex:['codex-cli','openai-codex','GPT-5.3-Codex'],gemini:['gemini-cli','google-gemini','Gemini 2.5 Pro'],
    claude:['claude-code','Claude Code','claude-opus-4'],antigravity:['agy'],copilot:['gh-copilot','github-copilot'],
    cursor:['cursor-agent'],opencode:['opencode2'],deepseek:[],qwen:['qwen-code'],kimi:['kimi-cli'],
    grok:['grokbuild'],qoder:['qoder-cn'],mimo:['mimo-code'],pi:[],kiro:['kiro-cli'],amp:[],
    muse:['meta-muse-code'],glm:['chatglm'],hermes:['hermes-agent'],codebuddy:[],devin:[],goose:[],
    cline:[],kilocode:[],openclaw:[],openhands:[],trae:[],zai:[],anthropic:[],google:[],mistral:[],
    ollama:[],perplexity:[],windsurf:[],minimax:[],doubao:[],
    agent:['unknown-provider','<img onerror=x>','codex-lookalike','__proto__','constructor']
  }
  const shapes=new Set()
  for(const [id,aliases] of Object.entries(providers)){
    let expected
    for(const agent of [id,...aliases]){
      mock.scenario={sessions:ss,selectedId:'a',root:{id:'turn',agent,task:'Review',state:'working'}}
      await tick()
      const icon=svgBadge($('#rows').children[0])
      assert.equal(icon.id,id,agent)
      if(expected)assert.deepEqual(icon.paths,expected,agent)
      else expected=icon.paths
    }
    shapes.add(JSON.stringify(expected))
  }
  assert.equal(shapes.size,Object.keys(providers).length,'providers have distinct glyphs')
})

test('Repeated color icons use only gradients defined inside their own node',async()=>{
  const {$,mock,tick,click}=panel('en-US')
  await tick()
  click('#mode-toggle')
  click('#allow')
  const root={id:'turn',agent:'gemini',state:'working',children:[
    {id:'a',agent:'gemini-cli',state:'done'},{id:'b',agent:'gemini',state:'working'}
  ]}
  mock.scenario={root,selectedId:'a',sessions:ss}
  await tick()
  const ids=new Set()
  const rows=$('#rows').children
  assert(rows.length>=5)
  for(const row of rows){
    const local=new Set(),refs=[]
    function inspect(node){
      if(node.id){
        assert(!ids.has(node.id))
        ids.add(node.id)
        local.add(node.id)
      }
      if(node.fill?.startsWith('url('))refs.push(node.fill)
      node.children.forEach(inspect)
    }
    inspect(row.children[0].children[0])
    assert(refs.length>0)
    for(const ref of refs)assert(local.has(ref.match(/^url\(#([\w-]+)\)$/)[1]))
  }
})

test('Agent badges, parallel and nested live paths, return transitions and session changes',async()=>{
  const ui=panel('en-US')
  const {$,mock,calls,tick,workspace,click}=ui
  const c={id:'C',agent:'gemini',task:'A',started:100,state:'working'}
  const root={id:'a',agent:'codex',task:'Fix',started:30,state:'working',summary:'work',children:[c],steps:Array.from({length:12},(_,i)=>({text:'Step'+i,at:i+1}))}
  await tick()
  click('#mode-toggle')
  click('#allow')
  mock.scenario={root,sessions:ss,selectedId:'a'}
  const rows=$('#rows'),rails=$('#rails')
  const roles=()=>rows.children.map(r=>r.className.split(' ')[1]).join(' ')
  const row=(role,index=0)=>{
    const found=rows.children.filter(r=>r.className.split(' ').includes(role))[index]
    assert(found,'missing '+role+' #'+index)
    return found
  }
  const badgeId=(r,i)=>svgBadge(row(r,i)).id
  const edges=(...live)=>{
    const ids=rails.children.map(p=>p.dataset.key)
    assert.equal(new Set(ids).size,ids.length,'one path per edge')
    for(const p of rails.children){
      assert.equal(p.dataset.live,live.includes(p.dataset.key)?'1':'0','live halo on '+p.dataset.key)
      assert(!p.d.includes('NaN'))
    }
    for(const id of live)assert(ids.includes(id),'missing live edge '+id)
  }
  await tick()
  assert.equal(roles(),'begin fork worker')
  assert.equal(rails.children.length,2)
  assert.equal(calls[0].workspaceId,'first')
  const codexIcon=badgeId('begin')
  assert.equal(codexIcon,'codex')
  assert.match(label(row('worker')),/Running/)
  assert.match(label(row('fork')),/Assigned to Gemini/)
  assert.equal(badgeId('fork'),codexIcon)

  const geminiIcon=badgeId('worker')
  assert.equal(geminiIcon,'gemini')
  assert.notEqual(geminiIcon,codexIcon)
  assert.match(row('worker').className,/\bworking\b/)
  assert(label(row('fork')).includes('Gemini'))
  assert(label(row('worker')).includes('A'),'one-character task labels survive')
  edges('root/C-out')
  const outbound=rails.children.find(p=>p.dataset.key==='root/C-out')
  c.state='done';c.ended=111;c.summary='done'
  await tick()
  assert.equal(roles(),'begin fork worker join end')
  assert.equal(rails.children.length,3)
  assert.equal(rails.children.find(p=>p.dataset.key==='root/C-out'),outbound,'reuse the path when a branch settles')
  edges()
  assert.doesNotMatch(row('worker').className,/\bworking\b/)
  for(const role of ['begin','fork','join','end'])assert.equal(badgeId(role),codexIcon)
  assert.equal(rails.children.at(-1).class,'new')
  assert(rails.children.at(-1).d.includes('C'))
  assert(!rails.children.at(-1).d.includes('NaN'))
  const top=rows.children[0];top.open=true;top.ontoggle()
  assert.equal(top.children.at(-1).children.at(-1).children.length,6)
  top.children.at(-1).querySelector('button').onclick()
  assert.equal(top.children.at(-1).children.at(-1).children.length,12)
  const parallel={...c,id:'D',started:101,agent:'claude',task:'查'}
  root.children.push(parallel)
  await tick()
  assert.equal(roles(),'begin fork fork worker worker join join end')
  assert.equal(rails.children.length,5)
  edges()
  for(const i of [0,1]){
    assert.equal(badgeId('fork',i),codexIcon)
    assert.equal(badgeId('join',i),codexIcon)
  }
  const claudeIcon=badgeId('worker',1)
  assert.equal(claudeIcon,'claude')
  assert.notEqual(claudeIcon,codexIcon)
  assert.notEqual(claudeIcon,geminiIcon)
  assert(label(row('worker',1)).includes('查'))
  for(const n of [c,parallel]){delete n.ended;delete n.summary}
  c.state='waiting';parallel.state='working'
  await tick()
  assert.equal(roles(),'begin fork fork worker worker')
  edges('root/D-out')
  assert.match(row('worker',0).className,/\bwaiting\b/)
  assert.match(row('worker',1).className,/\bworking\b/)
  c.state='working';parallel.state='waiting'
  await tick()
  edges('root/C-out')
  assert.match(row('worker',0).className,/\bworking\b/)
  assert.match(row('worker',1).className,/\bwaiting\b/)
  parallel.state='working'
  await tick()
  edges('root/C-out','root/D-out')
  parallel.state='done';parallel.ended=115
  c.children=[{id:'K',agent:'claude',state:'working',task:'核验',started:103}]
  await tick()
  edges('root/C-out','root/C/K-out','root/C-rail')
  assert.equal(badgeId('fork',0),codexIcon)
  assert.equal(badgeId('fork',1),geminiIcon)
  assert.equal(badgeId('worker',1),claudeIcon)
  c.children[0].state='done';c.children[0].ended=106
  await tick()
  edges('root/C-out','root/C-rail')
  assert.equal(badgeId('join',0),geminiIcon)

  c.state='done';c.ended=111
  await tick()
  assert.equal(roles(),'begin fork worker fork worker join join fork worker join end')
  edges()
  assert.equal(badgeId('join',1),codexIcon)
  assert.equal(badgeId('join',2),codexIcon)
  root.agent='gemini'
  root.children=[parallel]
  for(const state of ['failed','cancelled','done']){
    parallel.state=state
    await tick()
    assert.equal(roles(),'begin fork worker join end')
    edges()
    const icons=['begin','fork','join','end']

    for(const role of icons)assert.equal(badgeId(role),geminiIcon)
    assert.equal(badgeId('worker'),claudeIcon)
  }
  root.agent='claude'
  parallel.agent='codex'
  await tick()
  for(const role of ['begin','fork','join','end'])assert.equal(badgeId(role),claudeIcon)
  assert.equal(badgeId('worker'),codexIcon)
  edges()
  root.agent='codex'
  root.children=[]
  await tick()
  assert.equal(roles(),'begin step step step step end')
  edges()
  const picker=$('#session')
  picker.value='b';picker.events.change()
  assert.equal(roles(),'')
  mock.scenario={...mock.scenario,selectedId:'b',root:{id:'b',agent:'<img onerror=x>',task:'<b>hi</b>',state:'unknown'}}
  await tick()
  assert.equal(roles(),'begin')
  assert.equal(calls.at(-1).sessionId,'b')
  assert.equal(badgeId('begin'),'agent')
  assert.match(label(row('begin')),/<b>hi<\/b>/)
  let resolve
  mock.scenario=new Promise(r=>resolve=r)
  const late=tick()
  workspace('second')
  assert.equal(roles(),'')
  resolve({root,selectedId:'a',sessions:ss})
  await late
  assert.equal(roles(),'')
  mock.scenario={root,selectedId:'a',sessions:ss}
  await tick()
  assert.equal(calls.at(-1).workspaceId,'second')
  assert.equal(calls.at(-1).detailed,false)
  assert.equal(calls.at(-1).sessionId,undefined)
  assert.equal(roles(),'begin step step step step end')
  assert.equal(ui.maxRunning,1)
  mock.scenario={sessions:[]}
  await tick()
  assert.equal(roles(),'')
})

test('Only native calls get numbered thin paths, nested returns and per-branch status',async()=>{
  const {$,mock,tick,click}=panel('zh-CN')
  const node=(id,started,subagent=true)=>({id,started,agent:'codex',task:'检查图标',state:'working',subagent})
  const root=node('main',1,false)
  const cli=node('cli',3,false),a=node('a',5),b=node('b',8),inner=node('nested',9)
  root.children=[cli]
  cli.children=[a,b]
  a.children=[inner]
  mock.scenario={sessions:ss,selectedId:'a',root}
  await tick()
  click('#mode-toggle');click('#allow')
  await tick()
  const rows=() => $('#rows').children
  const workers=()=>rows().filter(r=>r.className.includes('worker'))
  const joins=()=>rows().filter(r=>r.className.includes('join'))
  const edge=key=>$('#rails').children.find(p=>p.dataset.key===key)
  const check=(key,native,live)=>{
    const path=edge(key)
    assert(path,key)
    assert.equal(path.dataset.subagent,native?'1':'0',key)
    assert.equal(path.dataset.live,live?'1':'0',key)
    assert.doesNotMatch(path.d,/NaN|Infinity|undefined/)
    if(!key.endsWith('-rail')&&key!=='spine')assert.match(path.d,/C/)
    return path
  }
  check('spine',false,false)
  check('root/cli-out',false,true)
  check('root/cli-rail',false,true)
  const first=check('root/cli/a-out',true,true)
  check('root/cli/a-rail',true,true)
  check('root/cli/a/nested-out',true,true)
  check('root/cli/b-out',true,true)
  assert.equal(joins().length,0)
  assert.equal(workers().length,4)
  for(const row of workers())assert.equal(svgBadge(row).id,'codex')
  assert.doesNotMatch(label(workers()[0]),/子智能体/)
  assert.match(label(workers()[1]),/子智能体 #1执行中.*检查图标/)
  assert.match(label(workers()[2]),/子智能体 #1\.1执行中/)
  assert.match(label(workers()[3]),/子智能体 #2执行中/)
  const lane=r=>Number(r.style['--lane'])
  const laneOf=workers().map(lane)
  assert.equal(new Set(laneOf).size,4)
  assert(laneOf[2]>laneOf[1]&&laneOf[1]>laneOf[0])
  const nestedRow=workers()[2]
  nestedRow.open=true;nestedRow.ontoggle()
  inner.state='done';inner.ended=20;inner.summary='图标已核验'
  b.state='waiting'
  await tick()
  assert(workers()[2].open)
  assert.match(label(workers()[2]),/图标已核验/)
  assert.match(label(joins()[0]),/#1\.1.*结果返回 Codex #1.*图标已核验/)
  assert.equal(lane(joins()[0]),lane(workers()[1]))
  check('root/cli/a/nested-out',true,false)
  check('root/cli/a/nested-in',true,false)
  check('root/cli/b-out',true,false)
  assert.equal(edge('root/cli/b-in'),undefined)
  assert.equal(check('root/cli/a-out',true,true),first)
  b.state='failed';b.ended=22
  a.state='cancelled';a.ended=24
  cli.state='done';cli.ended=25
  root.state='done';root.ended=28
  await tick()
  check('root/cli/b-in',true,false)
  check('root/cli/a-in',true,false)
  check('root/cli/a-rail',true,false)
  check('root/cli-in',false,false)
  assert.equal(joins().length,4)
  assert.match(label(joins()[1]),/#2.*任务失败/)
  assert.match(label(joins()[2]),/#1.*已取消/)
  assert.equal(lane(joins()[2]),lane(workers()[0]))
  assert($('#rails').children.every(p=>p.dataset.live==='0'))
  click('#language');await tick()
  assert.match(label(workers()[2]),/Subagent #1\.1.*Done/)
  assert.match(label(joins()[0]),/Result sent to Codex #1/)
})

test('Native lanes stay distinct at depth, with stable labels across late events and resets',async()=>{
  const {$,mock,tick}=panel('en-US')
  $('main').clientWidth=252
  $('#timeline').clientWidth=252
  const node=(id,started)=>({agent:'claude',task:id,id,started,subagent:true,state:'working',children:[]})
  const root={...node('main',1),subagent:false}
  let p=root
  for(let d=1;d<=6;d++){
    const next=node('level-'+d,d+2)
    p.children.push(next);p=next
  }
  mock.scenario={sessions:ss,selectedId:'a',root}
  await tick()
  const workers=()=>$('#rows').children.filter(r=>r.className.includes('worker'))
  assert.deepEqual(workers().map(r=>r.style['--lane']),['1','2','3','4','5','6'])
  assert.match(label(workers().at(-1)),/Subagent #1\.1\.1\.1\.1\.1/)
  const peers=[node('peer1',12),node('peer2',14),node('peer3',17)]
  root.children.push(...peers)
  await tick()
  for(const [i,peer] of peers.entries())assert.match(label(workers().find(w=>label(w).includes(peer.id))),new RegExp('Subagent #'+(i+2)))
  peers[2].started=2
  await tick()
  assert.match(label(workers()[0]),/Subagent #4.*peer3/)
  assert.equal($('#rails').children.filter(p=>p.dataset.subagent==='1'&&p.dataset.key.endsWith('-out')).length,9)
  mock.scenario={sessions:ss,selectedId:'b',root:{...root,id:'other',children:[peers[2]]}}
  await tick()
  assert.match(label(workers()[0]),/Subagent #1.*peer3/)
})

test('Basic mode shows other agents separately, never invents a handoff or enables local reads',async()=>{
  const {$,mock,tick,calls,workspace}=panel('zh-CN')
  const sessions=[{id:'x',agent:'codex',title:'检查排版',state:'working'},
    {id:'y',agent:'agy',title:'准备演示',state:'waiting'}]
  const scenario=({id,agent,title,state})=>({sessions,statusOnly:true,selectedId:id,root:{id,agent,task:title,state}})
  mock.scenario=scenario(sessions[0])
  await tick()
  assert.match(label($('#peers')),/同一工作区的其他 AI.*Antigravity.*等待中.*准备演示/)
  assertOnlyMainLine($)
  const peer=$('#peers').children[1]
  assert.equal(peer.children[0].dataset.icon,'antigravity')
  peer.onclick()
  mock.scenario=scenario(sessions[1])
  await tick()
  assert.equal(calls.at(-1).sessionId,'y')
  assert.match(label($('#rows')),/Antigravity/)
  assert.match(label($('#peers')),/Codex/)
  assertOnlyMainLine($)
  workspace('another')
  assert.equal($('#peers').children.length,0)
  assert(!calls.some(c=>c.detailed))
})

test('Basic mode draws one normal branch under the lead and follows a reused worker',async()=>{
  const {$,mock,tick,calls,click,workspace}=panel('zh-CN')
  const main={id:'host-a',agent:'agy',title:'antigravity',state:'working',assignment:'',stable:true}
  const other={id:'host-b',agent:'codex',title:'上次任务',state:'working',assignment:'检查文档排版',stable:true}
  const configure=(selected,others=[])=>{
    mock.scenario={sessions:[main,other,...others],statusOnly:true,selectedId:selected.id,
      root:{id:selected.id,agent:selected.agent,task:selected.title,state:selected.state,children:[]}}
  }
  const rails=()=>$('#rails').children
  const rows=()=>$('#rows').children
  const check=()=>{
    assert.equal(rows().length,2)
    assert.equal(svgBadge(rows()[0]).id,'antigravity')
    assert.equal(svgBadge(rows()[1]).id,'codex')
    assert.equal($('#peers').hidden,true)
    assert.equal($('#grouping').hidden,false)
    assert.equal(rails().length,2)
    assert.equal(rails()[1].dataset.subagent,'0')
    assert.equal(rails()[1].dataset.live,'1')
    assert.match(rails()[1].d,/C/)
    assert.doesNotMatch(label($('#rows')),/上次任务|子智能体/)
  }
  configure(other)
  await tick()
  check()
  assert.match(label($('#basis')),/任务状态/)
  const select=$('#session')
  select.value=main.id;select.events.change()
  configure(main)
  await tick()
  check()
  assert.match(label($('#basis')),/所选主线/)
  assert.equal(calls.at(-1).sessionId,main.id)
  const first=rails()[1].dataset.key
  other.assignment='核对图标'
  await tick()
  check()
  assert.notEqual(rails()[1].dataset.key,first)
  assert.match(label(rows()[1]),/核对图标/)
  other.assignment=''
  await tick()
  check()
  assert.match(label(rows()[1]),/核对图标/)
  main.state='waiting'
  await tick()
  check()
  other.state='done';other.assignment=''
  await tick()
  assert.deepEqual(rows().map(e=>e.className.split(' ')[1]),['begin','worker','join'])
  assert(rails().every(p=>p.dataset.live==='0'))
  assert.match(label(rows()[1]),/已完成.*核对图标/)
  assert.match(label(rows()[2]),/回到 .*Antigravity.*主线/)
  assert.doesNotMatch(label(rows()[2]),/结果返回/)
  other.state='working';other.assignment='检查目录'
  await tick()
  assert.match(label($('#rows')),/已完成.*核对图标.*回到 .*Antigravity.*执行中.*检查目录/)
  assert.equal(rails().filter(p=>p.dataset.live==='1').length,1)
  click('#separate')
  await tick()
  assertOnlyMainLine($)
  assert.match(label($('#peers')),/检查目录/)
  const connect=$('#peers').children[1].children[1]
  assert.match(label(connect),/设为分支/)
  connect.onclick();await tick()
  check()
  assert.match(label($('#basis')),/手动/)
  mock.scenario.sessions=[main]
  await tick()
  assertOnlyMainLine($)
  assert.doesNotMatch(label($('#rows')),/结果返回/)
  workspace('next')
  assert.equal($('#grouping').hidden,true)
  assert.equal(rows().length,0)
  assert(!calls.some(c=>c.detailed))
})

test('No automatic branch for unrelated rows, multiple leads, unavailable IDs, or a pinned worker',async()=>{
  const {$,mock,tick,calls}=panel('en')
  const lead={id:'lead',agent:'agy',state:'working',stable:true,title:'antigravity'}
  const other={id:'worker',agent:'codex',state:'working',title:'Review formatting',stable:true}
  const root={id:other.id,agent:'codex',task:'Check',state:'working'}
  mock.scenario={selectedId:other.id,root,statusOnly:true,sessions:[lead,other]}
  await tick()
  const lines=()=>$('#rails').children.length
  assertOnlyMainLine($)
  other.assignment='Review formatting'
  mock.scenario.sessions.push({...lead,id:'other-lead'})
  await tick()
  assertOnlyMainLine($)
  mock.scenario.sessions.pop()
  const select=$('#session')
  select.value=other.id;select.events.change();await tick()
  assertOnlyMainLine($)
  select.value=lead.id;select.events.change()
  mock.scenario.selectedId=lead.id
  mock.scenario.root={...root,id:lead.id,agent:lead.agent}
  other.assignment=''
  await tick()
  assert.equal(lines(),2,'pinning a working lead allows a title-only layout')
  assert.match(label($('#basis')),/selected lead/)
  assert(!calls.some(c=>c.detailed))
  const missing=panel('en')
  missing.mock.context={}
  missing.mock.focus={selected:true,workspaceKey:null}
  other.assignment='Check text'
  missing.mock.scenario=mock.scenario
  await missing.tick()
  assert.equal(missing.$('#rails').children.length,0)
})

test('Basic layout rechecks active candidates and lead changes during polling',async()=>{
  const {$,mock,tick}=panel('en')
  const lead={id:'p',agent:'agy',title:'Lead',state:'working',stable:true}
  const worker={id:'w',agent:'codex',title:'Old tab',assignment:'Prepare report',state:'working',stable:true}
  const sessions=[lead,worker]
  mock.scenario={sessions,selectedId:lead.id,statusOnly:true,root:{...lead,task:lead.title}}
  await tick()
  const select=$('#session')
  select.value=lead.id;select.events.change()
  await tick()
  const lines=()=>$('#rails').children.length
  assert.equal(lines(),2)
  sessions.push({...worker,id:'second',assignment:'Check charts'})
  await tick()
  assertOnlyMainLine($)
  assert.equal($('#grouping').hidden,true)
  sessions.pop()
  await tick()
  assert.equal(lines(),2)
  worker.assignment=''
  lead.assignment='New task'
  await tick()
  assertOnlyMainLine($)
  assert.doesNotMatch(label($('#rows')),/Prepare report/)
})

function completedLeadPanel(assignment=false){
  const ui=panel('zh-CN')
  const {$,mock,tick}=ui
  const lead={id:'lead',agent:'antigravity',title:'antigravity',assignment:'',state:'done',stable:true}
  const worker={id:'worker',agent:'codex',title:assignment?'Phase 1':'Phase 2',
    assignment:assignment?'Phase 2':'',state:'working',stable:true}
  const show=async(selected,sessions=[worker,lead],follow=true)=>{
    mock.scenario={sessions,statusOnly:true,follow,selectedId:selected.id,
      root:{id:selected.id,agent:selected.agent,task:selected.assignment||selected.title,state:selected.state,children:[]}}
    await tick()
  }
  const checkLive=task=>{
    const rows=$('#rows').children
    assert.deepEqual(rows.map(r=>svgBadge(r).id),['antigravity','codex'])
    assert.match(label(rows[0]),/主线.*本轮已结束.*Codex 正在后台执行/)
    assert.match(rows[1].className,/\bworker\b.*\bworking\b/)
    assert(label(rows[1]).includes(task))
    assert.equal($('#peers').hidden,true)
    assert.equal($('#peers').children.length,0)
    const curves=$('#rails').children.filter(p=>p.d.includes('C'))
    assert.equal(curves.length,1)
    assert.equal(curves[0].dataset.subagent,'0')
    assert.equal(curves[0].dataset.live,'1')
    assert.doesNotMatch(curves[0].d,/NaN|Infinity|undefined/)
  }
  return {...ui,lead,worker,show,checkLive}
}

test('Basic auto-follow puts a completed generic lead above the active task from either selection',async()=>{
  for(const assignment of [false,true])for(const selected of ['lead','worker']){
    const ui=completedLeadPanel(assignment)
    await ui.show(ui[selected])
    ui.checkLive('Phase 2')
    assert(ui.calls.every(c=>!c.detailed&&!c.sessionId))
  }
})

test('Pinning a completed lead keeps the ordinary branch through completion and reuse of the same worker',async()=>{
  for(const assignment of [false,true]){
    const {$,lead,worker,calls,show,checkLive}=completedLeadPanel(assignment)
    await show(lead,[lead])
    const picker=$('#session')
    picker.value=lead.id
    picker.events.change()
    const update=()=>show(lead,[lead,worker],false)
    await update()
    assert.equal(calls.at(-1).sessionId,lead.id)
    checkLive('Phase 2')
    worker.state='done'
    worker.assignment=''
    await update()
    const rows=$('#rows').children
    assert.deepEqual(rows.map(r=>svgBadge(r).id),['antigravity','codex','antigravity'])
    assert.match(rows[2].className,/\bjoin\b/)
    assert.match(label(rows[1]),/Phase 2/)
    assert.equal($('#peers').hidden,true)
    assert.equal($('#rails').children.filter(p=>p.d.includes('C')).length,2)
    assert($('#rails').children.every(p=>p.dataset.live==='0'))
    worker.state='working'
    worker[assignment?'assignment':'title']='Phase 3'
    await update()
    const phases=$('#rows').children
    assert.deepEqual(phases.map(r=>svgBadge(r).id),['antigravity','codex','antigravity','codex'])
    assert.match(label(phases[1]),/已完成.*Phase 2/)
    assert.match(label(phases[3]),/执行中.*Phase 3/)
    assert.doesNotMatch(label($('#rows')),/Phase 1/)
    assert.equal($('#rails').children.filter(p=>p.dataset.live==='1').length,1)
    assert.equal($('#rails').children.filter(p=>p.d.includes('C')).length,3)
    assert(calls.every(c=>!c.detailed))
  }
})

test('Basic auto-follow leaves ambiguous completed leads, untitled work and failed leads separate',async()=>{
  for(const variant of ['multiple','untitled','failed','cancelled','named']){
    const {$,lead,worker,show}=completedLeadPanel(true)
    const sessions=[worker,lead]
    if(variant==='multiple')sessions.push({...lead,id:'second-lead'})
    if(variant==='untitled')Object.assign(worker,{title:'codex',assignment:''})
    if(variant==='failed'||variant==='cancelled')lead.state=variant
    if(variant==='named')lead.title='Another project'
    await show(worker,sessions)
    assertOnlyMainLine($)
    assert.equal($('#peers').hidden,false,variant)
    assert.equal(svgBadge($('#rows').children[0]).id,'codex',variant)
  }
})

test('A completed lead cannot keep an automatic link after more candidates appear or a split',async()=>{
  const {lead,worker,checkLive,show,click,$}=completedLeadPanel()
  await show(worker)
  checkLive('Phase 2')
  await show(worker,[worker,lead,{...lead,id:'another'}])
  assertOnlyMainLine($)
  await show(worker)
  checkLive('Phase 2')
  click('#separate')
  await show(lead,[lead,worker],false)
  assertOnlyMainLine($)
  assert.match(label($('#peers')),/Codex.*Phase 2/)
  await show(lead,[lead,worker],false)
  assertOnlyMainLine($)
})

test('A skipped status is a stage change, never a fabricated success or a native call',async()=>{
  const {lead,worker,show,$,workspace}=completedLeadPanel()
  await show(worker)
  worker.title='Phase 3: Prepare figures'
  await show(worker)
  await show(lead)
  assert.match(label($('#rows')),/已切换.*Phase 2.*未收到上阶段结束状态.*执行中.*Phase 3/)
  assert.doesNotMatch(label($('#rows')),/已完成|子智能体/)
  assert.equal($('#rows').children.length,4)
  assert.equal($('#rails').children.filter(p=>p.dataset.live==='1').length,1)
  workspace('fresh')
  await show(worker)
  assert.doesNotMatch(label($('#rows')),/Phase 2/)
})

test('Direct Codex phases, nested spawns and no host worker, bounded to the visible workspace',async()=>{
  const {$,mock,tick,calls,workspace,hide}=panel('zh-CN')
  const run=(id,state,start,children=[])=>({flow:'flow',lead:'准备投稿',node:{id,agent:'codex',
    state,task:id,started:start,ended:state==='done'?start+1:undefined,children,steps:[]}})
  const snapshot={sessions:[],statusOnly:true,follow:true,root:null,liveRuns:[run('Phase 2','done',10)]}
  mock.scenario=snapshot
  await tick()
  const child={id:'child',agent:'codex',task:'检查',state:'working',subagent:true,children:[]}
  snapshot.liveRuns=[run('Phase 3','working',20,[child])]
  await tick()
  assert.match(label($('#rows')),/Antigravity.*Phase 2.*回到 .*Antigravity.*Phase 3.*子智能体 #1/)
  assert.equal($('#rails').children.filter(p=>p.dataset.live==='1'&&p.dataset.key.endsWith('-out')).length,2)
  assert.equal($('#rails').children.filter(p=>p.dataset.subagent==='1').length,1)
  assert.equal($('#peers').children.length,0)
  hide(true)
  assert.equal($('#rows').children.length,0)
  hide(false);snapshot.liveRuns=[]
  await tick()
  assert.equal($('#rows').children.length,0)
  snapshot.liveRuns=[run('new','working',30)]
  await tick()
  workspace('elsewhere')
  assert.equal($('#rows').children.length,0)
  assert(calls.every(c=>!c.detailed))
})

test('Stored basic graph survives empty host snapshots, keeps order and honors a fresh assignment',async()=>{
  const {$,mock,tick,calls}=panel('zh-CN')
  const stage=(task,state='done')=>({agent:'codex',task,state,id:task,children:[]})
  const data={sessions:[],statusOnly:true,follow:true,root:null,statusTrace:{
    id:'stages:r',agent:'antigravity',state:'done',updated:20,
    children:[stage('Phase 2'),stage('Phase 3'),stage('Phase 4','failed'),stage('Phase 5')]
  }}
  mock.scenario=data
  await tick()
  assert.match(label($('#rows')),/Phase 2.*回到 .*Antigravity.*Phase 3.*失败.*Phase 4.*Phase 5.*回到 .*Antigravity/)
  assert.equal($('#rails').children.length,9)
  assert.equal($('#rails').children.filter(p=>p.dataset.live==='1').length,0)
  data.statusTrace={...data.statusTrace,id:'stages:new',children:[stage('New job','working')]}
  await tick()
  assert.doesNotMatch(label($('#rows')),/Phase/)
  assert.match(label($('#rows')),/New job/)
  assert.equal($('#rails').children.filter(p=>p.dataset.live==='1').length,1)
  assert(calls.every(c=>!c.detailed))
})

test('Background retention moves a late nested spawn only once and settles sparse receipts',async()=>{
  const {$,mock,tick,hide}=panel('zh-CN')
  const run=(state,children)=>({flow:'first',lead:'Demo',node:{id:'job',agent:'codex',
    state,task:'Phase 3',started:100,children}})
  const child={id:'nested',agent:'codex',task:'check',state:'done',subagent:true,children:[]}
  const parent={...child,id:'parent',task:'review',state:'working',children:[child]}
  const data={sessions:[],statusOnly:true,follow:true,root:null,liveRuns:[run('working',[child])]}
  mock.scenario=data
  await tick()
  data.liveRuns=[run('working',[parent])]
  await tick()
  assert.equal($('#rows').children.filter(r=>r.className.includes('worker')&&r.className.includes('subagent')).length,2)
  assert.match(label($('#rows')),/review.*check/)
  data.liveRuns=[run('done',[{...parent,state:'done',children:[]}])]
  await tick()
  data.liveRuns=[]
  await tick()
  assert.match(label($('#rows')),/Phase 3.*review.*check.*回到 .*Antigravity/)
  assert.equal($('#rails').children.filter(p=>p.dataset.live==='1').length,0)
  hide(true)
  data.liveRuns=[run('done',[{...parent,state:'done'}])]
  hide(false)
  await tick()
  assert.match(label($('#rows')),/review.*check/)
  data.liveRuns=[{flow:'second',lead:'Next',node:{...child,subagent:false,id:'new',task:'Next task',started:200}}]
  await tick()
  assert.match(label($('#rows')),/Next task/)
  assert.doesNotMatch(label($('#rows')),/Phase 3|review|check/)
})

function ordinaryPanel(assignment='',task='antigravity'){
  const ui=panel('zh-CN')
  const session={id:'ordinary',agent:'antigravity',title:'antigravity',state:'working',assignment,stable:true}
  const root={id:session.id,agent:session.agent,task,state:session.state,children:[],steps:[]}
  ui.mock.scenario={sessions:[session],selectedId:session.id,statusOnly:true,follow:true,root}
  const taskRow=()=>{
    const rows=ui.$('#rows').children
    assert.equal(rows.length,2)
    assert.match(rows[0].className,/\bbegin\b/)
    assert.doesNotMatch(rows[0].className,/\bworking\b/)
    assert.match(rows[1].className,/\btask\b/)
    assert.deepEqual(rows.map(row=>svgBadge(row).id),['antigravity','antigravity'])
    const rails=ui.$('#rails').children
    assert.equal(rails.length,1)
    assert.match(rails[0].d,/^M[\d.]+ [\d.]+V[\d.]+$/)
    return rows[1]
  }
  return {...ui,session,root,taskRow}
}

test('A single basic task advances one node, keeps its assignment on repeat polls and settles in place',async()=>{
  const {session,root,taskRow,tick,calls}=ordinaryPanel('接下来还差什么','上次的标题')
  for(let i=0;i<3;i++){
    await tick()
    const row=taskRow()
    assert.match(row.className,/\bworking\b/)
    assert.match(label(row),/执行中.*接下来还差什么/)
    assert.doesNotMatch(label(row),/上次的标题/)
  }
  session.state=root.state='done'
  await tick()
  await tick()
  const row=taskRow()
  assert.match(row.className,/\bdone\b/)
  assert.match(label(row),/已完成.*接下来还差什么/)
  assert(calls.every(c=>!c.detailed))
})

test('An ordinary task uses a real root title and never substitutes a provider name or example question',async()=>{
  for(const task of ['核实交付清单','antigravity']){
    const {taskRow,tick}=ordinaryPanel('',task)
    await tick()
    const copy=taskRow().querySelector('summary').children[1]
    const caption=copy.children.find(child=>child.className==='text')
    if(task==='antigravity')assert.doesNotMatch(caption?label(caption):'',/antigravity|接下来还差什么/i)
    else assert.equal(label(caption),task)
  }
})


// A separate agent can have a main-line task. It must have no fork or join.
function assertOnlyMainLine($){
  const paths=$('#rails').children
  assert.equal(paths.length,1)
  assert.match(paths[0].d,/^M[\d.]+ [\d.]+V[\d.]+$/)
  assert.equal(paths[0].dataset.subagent,'0')
  assert.equal($('#rows').children.some(r=>/\b(worker|join|fork)\b/.test(r.className)),false)
}

test('A parent return gathers all visible child lanes without inventing a success',async()=>{
  const {$,mock,tick}=panel('zh-CN')
  const child=(id,state,children=[])=>({id,task:id,agent:'codex',state,subagent:true,children})
  const run=(state,kids)=>({flow:'blog',lead:'设计首页',node:{id:'layout',agent:'codex',started:5,
    task:'Phase 2',state,children:kids,ended:state==='done'?100:undefined}})
  const input={statusOnly:true,sessions:[],follow:true,liveRuns:[run('working',[
    child('配色','working',[child('检查','working')]),child('布局','failed')])]}
  mock.scenario=input
  await tick()
  input.liveRuns=[run('done',[child('配色','closed'),child('布局','closed')])]
  await tick()
  const count=s=>$('#rows').children.filter(r=>r.className.split(' ').includes(s)).length
  assert.equal(count('closed'),2)
  assert.equal(count('failed'),1)
  assert.equal(count('done'),1)
  assert.equal(count('join'),4)
  assert.equal($('#rails').children.filter(r=>r.dataset.key.endsWith('-in')).length,4)
  assert(!$('#rails').children.some(r=>r.dataset.live==='1'))
  assert.doesNotMatch(label($('#rows')),/状态未知/)
  assert.match(label($('#rows')),/随父任务结束.*未单独上报结果.*回到 .*Antigravity/)
  input.liveRuns=[run('done',[child('配色','done',[child('检查','cancelled')])])]
  await tick()
  assert.equal(count('closed'),0)
  assert.equal(count('done'),2)
  assert.equal(count('cancelled'),1)
  assert.equal(count('failed'),1)
  assert.equal(count('join'),4)
  assert.doesNotMatch(label($('#rows')),/随父任务结束|未单独上报结果/)
})

test('A first live snapshot flows to siblings with separate arrival times, a steady poll does not replay',async()=>{
  const {$,mock,tick,click}=panel('zh-CN')
  const children=['a','b'].map(id=>({agent:'codex',id,subagent:true,state:'working',task:id,started:20}))
  mock.scenario={statusOnly:true,sessions:[],follow:true,liveRuns:[
    {flow:'flow',lead:'test',node:{id:'layout',agent:'codex',started:10,state:'working',children}}]}
  await tick()
  const lines=$('#rails').children.filter(r=>r.dataset.key.endsWith('-out'))
  assert.equal(lines.length,3)
  const [root,first,second]=lines.map(r=>parseInt(r.style.animationDelay))
  assert(root===0&&first>=500&&second-first>=200)
  assert.equal($('#timeline').dataset.active,'yes')
  const original=$('#rows').children[1]
  await tick()
  assert.equal($('#rows').children[1],original)
  click('#motion')
  assert.equal($('#timeline').dataset.motion,'off')
  click('#motion')
  assert.equal($('#timeline').dataset.motion,'on')
})

test('Real lead stages bracket the delegated stage without creating extra workers',async()=>{
  const {$,mock,tick}=panel('zh-CN')
  const frame={flow:'flow',lead:'博客首页',before:'Phase 1 · 需求',node:{
    id:'layout',agent:'codex',started:10,task:'Phase 2 · 设计',state:'working',children:[]}}
  mock.scenario={statusOnly:true,sessions:[],follow:true,liveRuns:[frame]}
  await tick()
  assert.match(label($('#rows')),/Phase 1.*Phase 2/)
  frame.node.state='done'
  frame.node.ended=60
  frame.resume={id:'post',title:'Phase 3 · 总结',state:'working',at:63}
  await tick()
  assert.match(label($('#rows')),/Phase 1.*Phase 2.*回到 .*Antigravity.*Phase 3/)
  assert.equal($('#timeline').dataset.active,'yes')
  assert.equal($('#rows').children.filter(n=>n.className.includes('worker')).length,1)
  frame.resume.state='done'
  await tick()
  assert.equal($('#timeline').dataset.active,'no')
  assert.match(label($('#rows')),/Phase 3/)
})

test('Status events refresh immediately, switch to the independent agent and preserve manual selection',async()=>{
  const ui=panel('zh-CN')
  const {$,mock,tick,signal}=ui
  const run={flow:'test',lead:'首页方案',node:{id:'job',agent:'codex',task:'Phase 2',state:'done',started:10,ended:20}}
  mock.scenario={statusOnly:true,sessions:[],follow:true,liveRuns:[run]}
  await tick()
  assert.match(label($('#rows')),/Antigravity/)
  assert.equal(ui.delay,2000)
  signal({title:'untrusted',state:'working'})
  assert.equal(ui.delay,0)
  const task={sessionId:'c',agent:'codex',id:'main:c',state:'working',title:'检查首页'}
  mock.scenario={...mock.scenario,mainTask:task,selectedId:'c',sessions:[{...task,id:'c'}]}
  await tick()
  assert.equal(svgBadge($('#rows').children[0]).id,'codex')
  assert.doesNotMatch(label($('#rows')),/Antigravity|untrusted/)
  assert.match(label($('#rows')),/检查首页/)
  $('#session').value='direct:test'
  $('#session').events.change()
  await tick()
  assert.match(label($('#rows')),/Antigravity.*Phase 2/)
  signal({})
  await tick()
  assert.match(label($('#rows')),/Antigravity/)
  assert(ui.calls.every(c=>!c.detailed))
})
