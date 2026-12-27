/** Local, conservative display helpers. This module never executes a command. */
let locale='en'
export function setAdapterLocale(lang) {
  locale=typeof lang==='string' && /^zh(?:$|[-_])/i.test(lang)?'zh':'en'
}
export const adapterLabel=(en,zh)=>locale==='zh'?zh:en
// Hide the *whole* field for high-risk fragments. Removing just the first token
// of shell assignments, cookies or a multiline private key can expose the rest.
const sensitive=/(?:-----BEGIN |(?:\b(?:bearer|basic)\s+|sk-|gh[pousr]_|github_pat_|xox[baprs]-|AIza|eyJ|AKIA|ASIA)[\w+./=-]{8,}|(?:authorization|password|passwd|secret|token|api[-_]?key|access[-_]?key|cookie|private[-_ ]?key|密码|密钥|令牌)["']?\s*[:=]|--(?:api[-_]?key|token|password|secret|access[-_]?key)\b|:\/\/[^/\s]*@|(?:https?|ssh|file):\/\/|[A-Za-z0-9_+/=-]{48,})/i
const codeOrInternal=/(?:\x60\x60\x60|<\s*\/?(?:think(?:ing)?|reasoning|analysis|system|tool_call|tool_result|environment_context|instructions|command-[\w-]+)\b|\btools\.exec_command\s*\(|(?:^|[\s;|&])(?:codex|claude|gemini|agy|orca|opencode)(?:\.exe|\.cmd)?\s+(?:--?[\w-]+|exec|agent|worktree|run|orchestration)\b|(?:^|\n)\s*(?:[$#>]\s+|(?:[\w-]+=|[a-z]:[\\/]|~?\/[\w.-]+\/)|(?:pwsh|powershell|cmd|bash|sh|zsh|npm|npx|git|curl|python3?|node|rg|cat|echo|ls|rm|sudo|env|set-location|get-content|write-host)\s+))/i
export function clean(value, maxLength=100) {
  if (typeof value !== 'string') return ''
  const sample=value.slice(0,5000).replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,' ')
  if(sensitive.test(sample)||codeOrInternal.test(sample))return adapterLabel('[hidden]','[已隐藏]')
  const flat=sample.replace(/\s+/g,' ').trim()
  const n=Math.max(1,Math.min(900,Number(maxLength)||100))
  return flat.length>n?flat.slice(0,n-1).replace(/[\ud800-\udbff]$/,'')+'…':flat
}
const aliases = new Map(Object.entries({
  'claude-code':'claude','gemini-cli':'gemini','codex-cli':'codex','qwen':'qwen-code','google-gemini':'gemini',
  'cursor-agent':'cursor','agy':'antigravity','google-antigravity':'antigravity','antigravity-cli':'antigravity','gh-copilot':'copilot','qodercli':'qoder','opencode2':'opencode','kimi-cli':'kimi'
}))
export function agentKey(a) {
  const key=String(a||'').toLowerCase().trim().replace(/\s+/g,'-')
  return aliases.get(key)||(/^[a-z0-9][\w.-]{0,50}$/.test(key)?key:'agent')
}
const cli=new Set('codex claude gemini antigravity opencode copilot cursor kimi qwen-code codebuddy qoder qoder-cn pi mimo-code droid grok devin omp prime-agent muse zcode dsh jcode kiro hermes aider goose amp deepseek'.split(' '))
function tokens(s) {
  const out=[]
  let str='',quote=''
  for(let i=0;i<s.length;i++) {
    const c=s[i]
    if(c===quote){quote='';continue}
    if(!quote&&('"\''.includes(c))){quote=c;continue}
    if(!quote && /[\n;&|<>]/.test(c))break
    if(!quote&&/\s/.test(c)){if(str)out.push(str);str='';continue}
    if(c==='\\' && s[i+1]==='"'&&quote==='"'){str+='"';i++;continue}
    str+=c
  }
  if(quote)return []
  if(str)out.push(str)
  return out
}
const base=s=>String(s||'').split(/[\\/]/).pop().replace(/\.(exe|cmd|bat|ps1)$/i,'').toLowerCase()
function option(args,keys){
  for(let i=0;i<args.length;i++){
    if(keys.includes(args[i]))return args[i+1]
    for(const k of keys)if(args[i].startsWith(k+'='))return args[i].slice(k.length+1)
  }
}
export function parseDelegation(command,depth=0) {
  if(typeof command!=='string'||command.length>12000||depth>3||!command.trim())return null
  let source=command.trim()
  // Only inspect a literal command position, never mentions in comments, docs, or grep expressions.
  source=source.replace(/^(?:cd|set-location)\s+(?:"[^"]*"|'[^']*'|[^;&\n]+?)\s*(?:&&|;|\n)\s*/i,'').replace(/^&\s+/,'')
  let args=tokens(source)
  if(['bash','sh','pwsh','powershell','cmd','zsh'].includes(base(args[0]))){
    const i=args.findIndex(a=>/^(-l?c|-command|\/c)$/i.test(a))
    if(i<0)return null
    if(args.length===i+2)return parseDelegation(args[i+1],depth+1)
    args=args.slice(i+1)
  }
  if(args[0]==='env')args.shift()
  while(/^[A-Za-z_]\w*=/.test(args[0]))args.shift()
  if(args[0]==='command'||args[0]==='exec')args.shift()
  if(!args.length || args.length>200)return null
  let cmd=base(args.shift())
  if(cmd==='npx'||cmd==='bunx'){
    if(['-y','--yes'].includes(args[0]))args.shift()
    cmd=base(args.shift()).replace(/@[^@]+$/,'')
  }
  let agent=agentKey(cmd), task
  if(cmd==='orca'||cmd==='orca-dev'){
    if(!['agent launch','worktree create','orchestration worker-start'].includes(args.slice(0,2).join(' ')))return null
    const id=option(args,['--agent'])
    if(!id)return null
    agent=agentKey(id)
    task=option(args,['--prompt','--task-title','--subject','--title'])
    if(!task&&args[0]==='worktree')return null
  }else{
    if(!cli.has(agent)||args.some(a=>['--version','--help','-h','-v'].includes(a)))return null
    if(['auth','mcp','config','login','logout','models','update','doctor','plugins','plugin','status','install','extensions','skills','help','version','resume','sessions','completion','debug'].includes(args[0]))return null
    // Antigravity can run different model families. Only label explicit selectors.
    if(agent==='antigravity'){
      const model=option(args,['--model','-m'])||''
      const family=model.toLowerCase().match(/^(gemini|claude)(?:$|[-.])/)
      if(family)agent=family[1]
    }
    task=option(args,['--prompt','-p','--prompt-interactive','--message','--query','-q','--print'])
    if(!task||task.startsWith('-')){
      // An explicit "-" passes the task via stdin. Report the call, never
      // inspect redirected files or infer instructions from the shell text.
      const stdin=agent==='codex'&&args[0]==='exec'&&args.at(-1)==='-'
      const rest=stdin?args.slice(0,-1):args.slice()
      if(['exec','run','chat','-p','--print'].includes(rest[0]))rest.shift()
      const parts=[]
      while(rest.length){
        const tok=rest.shift()
        if(['--model','-m','--cwd','-C','--sandbox','--output-format','--output-last-message','-o','--agent','--config','-c','--approval-mode','--api-key','--token','--password','--secret','--access-key','--system-prompt','--add-dir','--profile','--session-id','--max-turns','--permission-mode','-i','--image','--input-format','--allowedTools','--disallowedTools'].includes(tok)){rest.shift();continue}
        if(tok.startsWith('-')&&!/^(?:--[A-Za-z-]+=.*|--|--print|--json|--full-auto|--skip-git-repo-check|--ephemeral|--non-interactive|--yes|-y|--yolo|--dangerously-skip-permissions)$/.test(tok))return null
        if(!tok.startsWith('-'))parts.push(tok)
      }
      task=parts.join(' ')
      if(!task&&stdin)task=adapterLabel('Background Codex task','Codex 后台任务')
      if(!task)return null
    }
  }
  if(agent==='agent')return null
  return {agent,task:clean(task,132)||adapterLabel('Delegated task','执行委派任务'),...((cmd==='orca'||cmd==='orca-dev')?{detached:true}:{})}
}
export function parseReceipt(text){
  let data=text
  if (typeof data==='string'){
    if(data.length>100000)return ''
    try{data=JSON.parse(data)}catch{
      const left=data.indexOf('{'),right=data.lastIndexOf('}')
      if(left<0 || right<left)return ''
      try{data=JSON.parse(data.slice(left,right+1))}catch{return ''}
    }
  }
  if(!data || typeof data!=='object'||data.ok===false)return ''
  const result=data.result||data
  const launch=result.launch||result
  const out=launch.outcome||launch
  const id=out.orcaSessionId||result.orcaSessionId||out.handle||result.agentHandle||''
  return String(id).match(/^(?:orca_session_id:)?([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i)?.[1]||''
}
