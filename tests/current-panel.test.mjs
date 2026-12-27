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
  get scrollHeight(){return this.className==='scroll'?Math.max(this.clientHeight,this.children[0].children[1].children.length*88):this.clientHeight}
  set scrollTop(v){this.top=this.className==='scroll'?Math.min(this.scrollHeight-this.clientHeight,v):v}
  get scrollTop(){return this.top}
  get selectedOptions(){return this.children.filter(c=>c.value===this.value)}
}
function panel(language='zh-CN'){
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
  $('main').append($('#empty'))
  const context={
    document:doc,window:{orca},orca,navigator:{language},
    Option:class{constructor(text,value){this.textContent=text;this.value=value}},
    ResizeObserver:class{observe(){} disconnect(){}},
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


const label=n=>typeof n==='string'?n:[n.textContent,...n.children.map(label)].filter(Boolean).join('')
const turn=(id,task='任务内容 '+id,state='working')=>({id,task,state,agent:'antigravity'})
const pane=(id,...turns)=>({id,title:'聊天 '+id,turns,agent:'antigravity'})
async function show(ui,...panes){
  Object.assign(ui.mock.scenario,{panes,focusedPaneId:panes[0]?.id})
  if(!ui.ready){
    await ui.tick()
    ui.click('#chat-toggle')
    ui.click('#allow')
    ui.ready=true
  }
  await ui.tick()
  assert.equal(ui.$('#notice').hidden,true)
}
function track(ui,i=0){
  const section=ui.$('main').children[i+1]
  const [heading,scroll,latest]=section.children
  const [timeline,waiting]=scroll.children
  const [rails,rows]=timeline.children
  return {section,heading,scroll,latest,timeline,waiting,rails,rows}
}

test('A normal chat follows the visible pane and displays the description at launch and completion',async()=>{
  const ui=panel()
  const item=turn('r1','核查图表误差'),a=pane('a',item)
  ui.mock.scenario.sessions=[{id:'other',title:'其他对话'}]
  ui.mock.scenario.liveRuns=[{id:'other-run',title:'其他任务'}]
  await show(ui,a)
  const {rows,rails}=track(ui)
  assert.equal(rows.children.length,2)
  assert.match(label(rows),/执行中.*核查图表误差/)
  assert.equal(rails.children.length,1)
  assert.equal(ui.$('#subject').textContent,'聊天 a')
  assert.doesNotMatch(label(ui.$('main')),/其他对话|其他任务|其他 AI|设为分支/)
  assert.equal(ui.delay,500)
  item.state='done'
  await show(ui,a)
  assert.match(label(rows),/已完成.*核查图表误差/)
  assert.equal(rails.children[0].dataset.live,'0')
  assert.equal(ui.delay,1000)
  assert(ui.calls.every(call=>!call.detailed&&!call.sessionId))
})

test('Actual nested tasks appear at launch, receive stable numbers and return to the lead',async()=>{
  const ui=panel()
  const item=turn('r1','正在处理当前请求')
  item.brief='检查分支'
  const a=pane('a',item)
  const child={...turn('c','本轮请求'),subagent:true,agent:'codex',summary:'核验配色'}
  child.children=[{...turn('n','核对暗色模式'),agent:'codex',subagent:true}]
  item.children=[child]
  await show(ui,a)
  const {rows,rails}=track(ui)
  assert.match(label(rows),/检查分支.*#1.*核验配色.*#1\.1.*核对暗色模式/)
  assert.doesNotMatch(label(rows),/正在处理当前请求|本轮请求/)
  assert.equal(rails.children.filter(p=>p.dataset.subagent==='1'&&p.dataset.live==='1').length,3)
  child.children[0].state=child.state=item.state='done'
  await show(ui,a)
  assert.equal(rows.children.filter(row=>row.className.includes('join')).length,2)
  assert.equal(rails.children.filter(p=>p.dataset.live==='1').length,0)
})

test('A new turn appends to the existing rail and preserves mounted rows, expanded details and paths',async()=>{
  const ui=panel(),a=pane('a',turn('r1','首轮','done'))
  await show(ui,a)
  const {rows,rails,scroll}=track(ui)
  const lead=rows.children[0],old=rows.children[1],first=rails.children[0]
  old.open=true
  old.ontoggle()
  a.turns.push(turn('r2','继续核查'))
  await show(ui,a)
  assert.equal(rows.children.length,3)
  assert.equal(rows.children[0],lead)
  assert.equal(rows.children[1],old)
  assert(old.open)
  assert.equal(rails.children[0],first)
  assert.equal(rails.children.length,2)
  assert.equal(rails.children[1].class,'new')
  assert.equal(scroll.scrollTop,0)
  const second=rails.children[1]
  a.turns[1].task='核查全部图表'
  await show(ui,a)
  assert.match(label(rows),/核查全部图表/)
  assert.equal(rails.children[1],second)
})

test('Each split has its own viewport, scroll-back pauses following, and returning to a tab skips replay',async()=>{
  const ui=panel(),a=pane('a',turn('r1')),b=pane('b',turn('r1','另一个任务'))
  a.position='左侧'
  b.position='右侧'
  await show(ui,a,b)
  const {scroll,latest,section,heading}=track(ui)
  assert.equal(ui.$('main').children.length,3)
  assert.equal(section.dataset.focused,'yes')
  assert.equal(track(ui,1).section.dataset.focused,'no')
  assert.equal(label(heading),'左侧聊天 a')
  assert.equal(label(track(ui,1).heading),'右侧聊天 b')
  assert.notEqual(track(ui,1).scroll,scroll)
  assert.doesNotMatch(label(section),/另一个任务/)
  for(let i=2;i<11;i++)a.turns.push(turn('r'+i))
  await show(ui,a,b)
  assert.equal(scroll.scrollTop,scroll.scrollHeight-scroll.clientHeight)
  assert.equal(track(ui,1).scroll.scrollTop,0)
  scroll.scrollTop=60
  scroll.events.scroll()
  assert(!latest.hidden)
  a.turns.push(turn('r11'))
  await show(ui,a,b)
  assert.equal(scroll.scrollTop,60)
  await show(ui,b)
  assert.equal(ui.$('main').children.length,2)
  assert(track(ui).heading.hidden)
  assert.doesNotMatch(label(ui.$('main')),/任务内容 r11/)
  await show(ui,a)
  const returned=track(ui)
  assert.equal(returned.scroll.scrollTop,60)
  assert(returned.rails.children.every(p=>p.class!=='new'))
  returned.latest.events.click()
  assert.equal(returned.scroll.scrollTop,returned.scroll.scrollHeight-returned.scroll.clientHeight)
  assert(returned.latest.hidden)
})

test('Empty panes remain distinct from an absent chat and detail consent ends when hidden',async()=>{
  const ui=panel(),a=pane('a')
  await show(ui,a)
  assert.equal(ui.$('#subject').textContent,'聊天 a')
  assert.equal(track(ui).waiting.hidden,false)
  assert.equal(track(ui).timeline.hidden,true)
  ui.click('#mode-toggle')
  assert.equal(ui.$('#permission').hidden,false)
  assert(ui.calls.every(call=>!call.detailed))
  ui.click('#allow')
  await show(ui,a)
  assert.equal(ui.calls.at(-1).detailed,true)
  ui.hide(true)
  ui.hide(false)
  await show(ui)
  assert.equal(ui.calls.at(-1).detailed,false)
  assert(!ui.calls.at(-1).currentChat)
  assert.equal(ui.$('main').children.length,1)
  assert.equal(ui.$('#subject').textContent,'')
})

test('Showing current steps does not replay the rail or reopen details the user has closed',async()=>{
  const ui=panel(),item=turn('job','验证滚动位置'),a=pane('a',item)
  await show(ui,a)
  ui.click('#mode-toggle')
  ui.click('#allow')
  item.steps=[{text:'运行布局测试'}]
  await show(ui,a)
  const {rows,rails}=track(ui)
  assert.notEqual(rails.children[0].class,'new')
  const row=rows.children.at(-1)
  assert(row.open)
  assert.match(label(row),/运行布局测试/)
  row.open=false
  row.ontoggle()
  item.steps.push({text:'执行其他测试'})
  await show(ui,a)
  assert(!rows.children.at(-1).open)
  ui.click('#mode-toggle')
  delete item.steps
  await show(ui,a)
  assert.equal(ui.calls.at(-1).detailed,false)
  assert.doesNotMatch(label(ui.$('main')),/运行布局测试|执行其他测试/)
})

test('A same-chat handover keeps the old turn and shows the next provider while it works',async()=>{
  const ui=panel(),chat=pane('shared',turn('before','核对图表','done'))
  await show(ui,chat)
  const {rows,rails}=track(ui)
  const priorRow=rows.children[1],priorLink=rails.children[0]
  chat.agent='codex'
  chat.turns.push({...turn('after','整理项目进度'),agent:'codex'})
  ui.signal({agent:'codex',state:'working'})
  assert.equal(ui.delay,0)
  await show(ui,chat)
  assert.equal(ui.$('#empty').hidden,true)
  assert.equal(rows.children[1],priorRow)
  assert.equal(rails.children[0],priorLink)
  assert.equal(rows.children.length,3)
  assert.match(label(rows),/已完成.*核对图表.*执行中.*整理项目进度/)
  assert.equal(rails.children.at(-1).dataset.live,'1')
  chat.turns[1].state='done'
  await show(ui,chat)
  assert.match(label(rows),/已完成.*核对图表.*已完成.*整理项目进度/)
  assert.equal(rails.children.at(-1).dataset.live,'0')
})

test('A transient worker failure during handover keeps the last verified graph and retries automatically',async()=>{
  const ui=panel(),chat=pane('same',turn('old','核实目录','done'))
  await show(ui,chat)
  const {rows}=track(ui)
  ui.mock.scenario={then(_resolve,reject){reject(new Error('temporarily unavailable'))}}
  ui.signal({agent:'codex'})
  await ui.tick()
  assert.equal(ui.$('#empty').hidden,true)
  assert.match(label(rows),/核实目录/)
  assert(ui.delay>0&&ui.delay<=2000)
  chat.agent='codex'
  chat.turns.push({...turn('new','查看文档'),agent:'codex'})
  ui.mock.scenario={}
  await show(ui,chat)
  assert.equal(ui.$('#empty').hidden,true)
  assert.match(label(track(ui).rows),/核实目录.*执行中.*查看文档/)
  assert.equal(ui.maxRunning,1)
})

test('An opaque workspace is checked again after a provider change and a failed first poll',async()=>{
  const ui=panel(),chat=pane('same',turn('old','整理数据','done'))
  ui.mock.context={}
  ui.mock.focus={workspaceKey:'opaque:one',selected:true}
  await show(ui,chat)
  ui.emitContext({})
  ui.mock.scenario={then(_resolve,reject){reject(new Error('provider changed'))}}
  await ui.tick()
  assert(ui.delay>0&&ui.delay<=2000)
  chat.agent='codex'
  chat.turns.push({...turn('new','核对结果'),agent:'codex'})
  ui.mock.scenario={}
  await show(ui,chat)
  assert.equal(ui.calls.at(-1).workspaceId,'opaque:one')
  assert.equal(ui.$('#empty').hidden,true)
  assert.match(label(track(ui).rows),/已完成.*整理数据.*执行中.*核对结果/)
  ui.emitContext({})
  ui.mock.focus={workspaceKey:'opaque:two',selected:true}
  await show(ui,pane('another',turn('other','另一个工作区')))
  assert.doesNotMatch(label(ui.$('main')),/整理数据|核对结果/)
  assert.equal(ui.calls.at(-1).workspaceId,'opaque:two')
  assert(!ui.calls.at(-1).currentChat)
})

test('Following a chat is opt-in and never confers workspace history access',async()=>{
  const ui=panel('en'),{$,calls,click,tick}=ui
  const a=pane('a',turn('lead','Compare fares'))
  ui.mock.scenario={panes:[a],sessions:[]}
  await tick()
  assert(!calls.at(-1).currentChat)
  click('#chat-toggle')
  assert.match($('#explanation').textContent,/visible chats/)
  await tick()
  assert(!calls.at(-1).currentChat)
  click('#cancel')
  click('#allow')
  await tick()
  assert(!calls.at(-1).currentChat)
  click('#mode-toggle')
  click('#chat-toggle')
  click('#allow')
  await tick()
  assert.equal(calls.at(-1).currentChat,true)
  assert.equal(calls.at(-1).detailed,false)
  assert.match(label(track(ui).rows),/Current task.*Running.*Compare fares/)
  click('#mode-toggle')
  assert.match($('#explanation').textContent,/current turn/)
  click('#allow')
  await tick()
  assert(calls.at(-1).currentChat&&calls.at(-1).detailed)
  click('#chat-toggle')
  await tick()
  assert(!calls.at(-1).currentChat&&!calls.at(-1).detailed)
  assert.equal($('#subject').textContent,'')
  assert.equal($('main').children.length,1)
  click('#chat-toggle')
  click('#allow')
  await tick()
  ui.workspace('other')
  await tick()
  assert(!calls.at(-1).currentChat&&!calls.at(-1).detailed)
})
