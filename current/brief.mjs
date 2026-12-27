// Generate the first caption synchronously. All inputs belong to one visible
// request. Scores let a verified assignment replace an initial inference.
import {briefSource, clean, taskLabel} from './delegate.mjs'

const han=/\p{Script=Han}/u
const role=/^(?:独立|负责|专职|专业|资深|高级|辅助|第二|中文|子)*(?:智能体|助手|专家|审查员|检查员|核算员|复核员|计算员|验证员|评审员|研究员|分析师|执行者|工作者|审阅者|子任务|代理|审核员|校对员|计算器|验证器|核查者|复核者|审计员|观察者|审稿人|核算|复算|验算|复核|验证|检查|审查|审核|评审|计算|分析|研究|审阅|校验|检查工作|交叉验证|数学验证|数学复核|数学计算|协助处理)[\s#\d]*$/
const verbs=/核对|核查|检查|校对|复核|核实|验证|确认|比较|对比|计算|核算|估算|分析|排查|审查|审阅|评估|设计|实现|修复|修改|测试|优化|查找|检索|搜索|调研|整理|汇总|总结|提取|翻译|撰写|编写|起草|润色|解释|判断|找出|推导|证明|推荐|规划|统计|制定|列出|梳理|审核|检查|复算|验算/
const trim=s=>s.replace(/^(?:(?:请|你|只需|只要|需要|负责|帮我|帮忙|麻烦|另外|分别|再|也|先|去|独立|协助|并行|单独|同时|仔细|完成|执行|本次|以下|现在|直接|一下|这次|着重|主要|重点|本轮|任务|子任务|工作|目标|要求|任务描述|任务内容|分工)[ ：:，,]*)+/,'')
  .replace(/(?:一下|一遍|一轮|看看|一下子|就好|即可|并回复|并返回|后告诉我|呢|吗|吧|了|的结果)$/,'').trim()
const caption=s=>clean(trim(s).replace(/^(?:用|使用)中文(?:回复|回答|输出)[，, ]*/,'')
  .replace(/^(?:看看|看一下|看下|帮忙看|检查下|检查一下)/,'检查')
  .replace(/(?:有没有问题|有无问题)$/,'').replace(/[.。？！!?，,；;：:\s]+$/,'')
  .replace(/^(?:检查|核对|确认|复核)(.{2,24})(?:是否写错|是否有误|有没有写错)$/,'核对$1是否准确'),38)
const words=s=>s.replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().replace(/[_./:-]+/g,' ')
const result=(task,briefRank)=>({task:clean(task,38),briefRank})
const empty=()=>result('',0)

// A description can be an entire instruction. Prefer an actionable clause
// over a role introduction, environment hint, or delivery instructions.
function chinese(text){
  if(!han.test(text))return ''
  const pieces=text.split(/[。！？!?；;]\s*/).slice(0,10)
    .map(s=>s.replace(/^(?:你是|作为|你作为|你的身份是)[^，,。]*[，,]?\s*/,''))
    .map(caption).filter(s=>s.length>=3&&han.test(s)&&!role.test(s)&&
      !/(?:智能体|专家|助手|分析师|核对员|核算员|验证员|评审员|审查员|复核员|校对员|验证器|审稿人|计算验证|算术复核|数学验算|子代理)[\d #]*$/.test(s)&&
      !/^(?:不要|禁止|不得|无需|不能|切勿|仅返回|只返回|只回复|只输出|只读|不需要|不访问|注意|限制|输出格式)/.test(s))
  return pieces.find(s=>verbs.test(s))||pieces[0]||''
}

// These are cues, not names assigned to agents. Match complete English
// words so e.g. "contest" does not imply a test run.
const actions=[
  ['复核',/\b(?:recheck|verify|verifier|verification|validator|validate|check|checker|audit|auditor|crosscheck|recalculate)\b|核对|复核|校核|验算|复算|核实|校验|交叉验证|独立算|再算/],
  ['审查',/\b(?:review|reviewer|critique|critic|inspect|inspection)\b|审阅|评审|审查|审稿/],
  ['比较',/\b(?:compare|comparison|contrast|versus|vs)\b|比较|对比/],
  ['核算',/\b(?:compute|calculate|calculation|calculator|math|arithmetic|estimate|costing)\b|计算|算出|算一算|算算|估算|核算/],
  ['测试',/\b(?:test|tests|testing|tester|qa)\b|测试/],
  ['分析',/\b(?:analysis|analyze|analyst|investigate|debug|diagnose)\b|分析|排查/],
  ['查找',/\b(?:find|search|lookup|research|researcher|explore|explorer)\b|查找|检索|搜索|调研/],
  ['修复',/\b(?:repair|fix|fixer|patch)\b|修复/],
  ['实现',/\b(?:implement|implementation|build|develop|developer)\b|实现|开发/],
  ['翻译',/\b(?:translate|translation|translator)\b|翻译/],
  ['润色',/\b(?:rewrite|edit|polish|editor|proofread)\b|润色|校对/],
  ['撰写',/\b(?:draft|write|writer|author)\b|起草|撰写|编写/],
  ['设计',/\b(?:design|designer|architect)\b|设计/],
  ['归纳',/\b(?:summarize|summary|summarizer|extract)\b|总结|整理|梳理/]
]
const topics=[
  ['图注',/\b(?:figure|chart|image) captions?\b|图注/],
  ['拼写',/\b(?:spelling|typos?)\b|错别字|拼写/],
  ['行文逻辑',/\b(?:logic|coherence|reasoning)\b|逻辑/],
  ['时间复杂度',/\btime complexity\b|时间复杂度/],
  ['空间复杂度',/\bspace complexity\b|空间复杂度/],
  ['参考文献',/\b(?:citations?|references?|bibliography|bibtex)\b|参考文献|引用格式/],
  ['图表',/\b(?:charts?|figures?|plots?)\b|图表|插图/],
  ['表格',/\b(?:tables?|spreadsheet)\b|表格/],
  ['实验数据',/\b(?:experiments?|metrics?|benchmarks?)\b|实验数据|实验指标/],
  ['论文',/\b(?:paper|manuscript)\b|论文/],
  ['文档',/\b(?:docs?|documentation|readme)\b|文档/],
  ['页面布局',/\b(?:layout|frontend|ui|css|responsive)\b|页面布局|界面布局/],
  ['接口',/\b(?:api|endpoint|interface)\b|接口/],
  ['数据库',/\b(?:database|db|sql|schema)\b|数据库/],
  ['代码',/\b(?:code|source|implementation)\b|代码/],
  ['测试用例',/\b(?:test|tests|coverage|regression)\b|测试用例/],
  ['性能',/\b(?:performance|latency|speed)\b|性能/],
  ['时间安排',/\b(?:time|schedule|timeline|duration)\b|时间安排|日程/],
  ['费用',/\b(?:costs?|price|pricing|expense|budget|fare|payment|fees?)\b|费用|预算|总价|成本/],
  ['折扣',/\b(?:discount|coupon)\b|折扣/],
  ['数据',/\b(?:data|dataset|statistics)\b|数据/]
]
const match=(patterns,s)=>patterns.find(([,re])=>re.test(s))?.[0]||''

// Keep the objects of a comparison or calculation, even if the request
// starts with background figures and the actual question is at the end.
function arithmetic(s,verb){
  const money=/元|块钱|每人|人均|便宜|划算|费用|省钱|预算|价格|成本|总价|折扣|开支|支出|运费|单价|[￥¥$]/.test(s)
  const compare=/还是|相比|哪[个种项一]|对比|比较|相差|差多少|更省|更便宜|更划算|更合适|更快|分别/.test(s)
  const unit=/人均|每[个]?人|平均分|平摊|均摊/.test(s)
  const choices=[...new Set(s.match(/[甲乙丙丁ABCD](?:方案|店|套餐|公司|平台)|方案[甲乙丙丁ABCD一二三四1234]/g)||
    s.match(/租车|自驾|开车|高铁|火车|动车|大巴|飞机|地铁|公交|骑行|步行|打车/g)||[])]
  const activity=verb||'核算'
  if(compare&&choices.length>=2){
    const subject=choices.slice(0,2).join('和')
    if(money)return activity+subject+'的'+(unit?'人均':'')+'费用差额'
    if(/时间|分钟|小时|用时|多久/.test(s))return activity+subject+'的用时差异'
  }
  if(!money){
    const items=[...s.matchAll(/\d+\s*(?:个|只|件|套|份|本|支|张|颗|斤|盒|箱)(\p{Script=Han}{1,8})/gu)]
      .map(m=>m[1].split(/[及和与或要共的分还在]/)[0]).filter(Boolean)
    if(items.length>=2&&/分成|分配|均分|分给|分多少/.test(s))return activity+items.slice(0,2).join('和')+'的分配方案'
    return ''
  }
  const names=[...new Set([...s.matchAll(/([\p{Script=Han}A-Za-z]{1,10})(?:的)?(?:每[箱盒本辆张件套台杯个]|单价|售价|标价|原价|订单|套餐)/gu)]
    .map(m=>m[1].replace(/^.*(?:要买|想买|采购|购买|订购|买了|算算|核算|对比|比较|订了|买|种|份|本|盒|个|和|的)/,'')).filter(x=>x.length>=2))]
  const subject=names.slice(0,2).join('和')
  if(compare)return activity+subject+(unit?'人均':'')+'费用差额'
  if(!subject&&!unit&&!/总价|合计|总共|一共|折扣|打.{1,3}折/.test(s))return ''
  const scope=/折|减免|满减|优惠/.test(s)?'优惠后':/运费|邮费|配送费/.test(s)?'含运费':''
  return activity+subject+scope+(unit?'人均费用':/总价|合计|总共|一共|总额/.test(s)?'总价':'费用')
}

function infer(request,hint,multiple,direct){
  const key=words(hint)
  const topic=match(topics,key)
  const action=match(actions,key)
  const clauses=request.split(/[。！？!?，,；;：:\n]/).map(s=>s.trim()).filter(Boolean)
  const relevant=clauses.filter(c=>!/^(?:不要|不需要|别|无需|不得|只回复|仅返回|最后|确认后|禁止|不准)/.test(c))
  const delegated=relevant.filter(c=>/子(?:智能体|代理|任务)|助手|同事|另一个人|分派|分工|独立|交叉验证|复核/.test(c))
  const specific=delegated.map(c=>caption(c.replace(/^.*?(?:子智能体|子代理|子任务|助手|同事|另一个人|分派给它|让它|让他|让其)/,'').replace(/^来/,'')))
    .filter(c=>verbs.test(c)&&c.length>=5&&!/^(?:确认后|检查一下|验证一下|核对一下|计算一下)|(?:一遍|一下|结果|答案|有没有问题)$/.test(c))
  if(specific.length===1&&!multiple)return specific[0]
  if(topic&&specific.length>1){
    const related=specific.filter(s=>s.includes(topic))
    if(related.length===1)return related[0]
  }
  const verb=action||match(actions,delegated.join(' '))||match(actions,request)
  const math=/\b(?:costs?|math|calculate|arithmetic|price|budget|discount|fare|amount|total|pricing|expense)\b/.test(key)||
    /算|总价|费用|多少[钱元]|人均|开支|省钱|划算|便宜/.test(request)
  if(math&&(!multiple||/费用|折扣/.test(topic)||/核算/.test(action))){
    const calculated=arithmetic(request,verb==='复核'?'复核':'核算')
    if(calculated)return calculated
  }
  const tasks=relevant.map(c=>caption(c.replace(/^.*?(?:能不能|可不可以|能否|请你|请帮我|麻烦你|我希望|帮我|需要你|请|让它)/,'')))
    .filter(c=>han.test(c)&&!role.test(c)&&c.length>3&&!/子智能体|助手|子代理|^(?:我[想有们]|你|只需要|结果|接着|并且|以及|确认后)/.test(c))
  const local=topic&&tasks.find(t=>t.includes(topic)&&verbs.test(t))
  if(local)return local
  if(topic&&(multiple||!tasks.length||direct&&match(topics,words(direct))))return (verb||'检查')+topic
  const focus=tasks.find(t=>verbs.test(t))||tasks.find(t=>/如何|什么|多少|是否|怎么|能否|哪/.test(t))||tasks[0]
  if(focus){
    const at=focus.search(verbs)
    if(at>=0&&at<8){
      const task=focus.slice(at)
      if(verb==='复核'&&/^(?:比较|核算|计算|统计|分析|估算)/.test(task))return '复核'+task.slice(2)
      return task
    }
    return (verb||'协助处理')+'「'+clean(focus,26)+'」'
  }
  return topic?(verb||'检查')+topic:''
}

export function branchBrief({title,label,prompt,request,assignment,agent,multiple=false,english=false}={}){
  const direct=briefSource(prompt,agent), name=taskLabel(label,agent), description=taskLabel(title,agent)
  const explicit=chinese(description)||chinese(name)
  if(explicit)return result(explicit,3)
  if(direct&&han.test(direct)){
    const purpose=chinese(direct)
    if(purpose)return result(purpose,4)
  }
  if(!multiple&&chinese(assignment||''))return result(chinese(assignment),3)
  if(prompt&&!direct)return empty()
  const context=briefSource(request,agent).slice(0,2048)
  // Preserve native English assignments in the English interface. An
  // English role on a Chinese request still gets a Chinese task caption.
  if(english&&!han.test(context)){
    const specific=s=>s&&!/^(?:independent |task |code )?(?:reviewer|verifier|checker|assistant|worker|explorer|agent|subagent|helper)(?: #?\d+)?$/i.test(s)
    const concise=s=>clean(s.split(/(?:[.!?]\s|$)/,1)[0],72)
    if(specific(description)&&description.includes(' '))return {task:concise(description),briefRank:3}
    if(direct)return {task:concise(direct),briefRank:4}
    if(specific(name)&&name.includes(' '))return {task:concise(name),briefRank:3}
    if(!multiple&&context)return {task:concise(context),briefRank:2}
    const hint=description||name
    return specific(hint)?{task:concise(hint.replace(/[_-]+/g,' ')),briefRank:1}:empty()
  }
  const hint=[description,name,direct.slice(0,240)].filter(Boolean).join(' ')
  const inferred=infer(context,hint,multiple,direct)
  if(inferred)return result(inferred,2)
  const action=match(actions,words(hint))
  return action?result(action+'本轮分派的内容',1):empty()
}
