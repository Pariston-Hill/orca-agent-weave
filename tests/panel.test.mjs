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
  insertBefore(c,p){const i=this.children.indexOf(p);c.parent=this;if(i===-1)this.children.push(c);else this.children.splice(i,0,c)}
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
  let timeout,running=0,maxRunning=0,workspaceCb,workspaceId='first'
  const calls=[]
  const mock={scenario:{sessions:[]}}
  const orca={
    on:(event,cb)=>{if(event==='workspace.changed')workspaceCb=cb},
    host:{call:async()=>({workspaceId})},
    plugin:{request:async(name,input)=>{
      calls.push(input)
      running++
      maxRunning=Math.max(running,maxRunning)
      try{return await mock.scenario}finally{running--}
    }}
  }
  const context={
    document:doc,window:{orca},orca,navigator:{language},
    Option:class{constructor(text,value){this.textContent=text;this.value=value}},
    ResizeObserver:class{observe(){}},
    setTimeout:cb=>{timeout=cb;return 1},clearTimeout:()=>{timeout=null}
  }
  vm.runInNewContext(html,context)
  return {
    $,doc,mock,calls,get maxRunning(){return maxRunning},
    tick:async()=>{const cb=timeout;timeout=null;await cb()},
    workspace:id=>{workspaceId=id;workspaceCb({context:{workspaceId:id}})},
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
