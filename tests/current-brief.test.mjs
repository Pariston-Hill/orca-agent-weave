import test from 'node:test'
import assert from 'node:assert/strict'
import {branchBrief} from '../current/brief.mjs'
import {taskLabel} from '../current/delegate.mjs'

test('A question within a review instruction stays readable across repeated title filtering',()=>{
  const request='帮忙写一则活动通知，再找个子智能体帮忙检查时间和地点有没有写错，最后直接给我一版就好。'
  for(const prompt of [undefined,'请检查时间和地点有没有写错。']){
    const {task}=branchBrief({label:'review',request,prompt})
    assert.equal(task,'核对时间和地点是否准确')
    assert.equal(taskLabel(taskLabel(task)),task)
  }
  assert.equal(taskLabel('这个图上有没有拼写错误？'),'检查图是否包含拼写错误')
})

test('A role or path is enough to contextualize the actual question, even after the first sentence',()=>{
  const request='三个人一起租车要300元。坐高铁每人往返95元。哪种更省钱？请找一个子智能体独立算一遍。'
  for(const label of ['trip_cost','Independent Math Verifier','数学复核员','/root/worker','']){
    const brief=branchBrief({label,request})
    assert.match(brief.task,/租车.*高铁.*人均.*费用/)
    assert.equal(brief.briefRank,2)
  }
})
test('A child instruction beyond the opening sentence is distinct from the main assignment',()=>{
  const request='我把第一章改完了，帮我写个总结。再让一个子智能体帮忙核对引文页码是否准确，最后一起回复。'
  const {task}=branchBrief({label:'independent_reviewer',request})
  assert.equal(task,'核对引文页码是否准确')
  assert.equal(branchBrief({request,prompt:'请整理附录的表格编号。只回复编号。'}).task,'整理附录的表格编号')
})
test('A current delegation wins over a generic Chinese job title, with distinct handling for peers',()=>{
  const request='请检查论文。'
  assert.equal(branchBrief({label:'数字核对员',request,prompt:'检查指标的小数位数。'}).task,'检查指标的小数位数')
  assert.equal(branchBrief({label:'citation_checker',request,multiple:true}).task,'复核参考文献')
  assert.equal(branchBrief({label:'figure_reviewer',request,multiple:true}).task,'审查图表')
})
test('Raw file references, secrets, and opt-outs are not reused when inferring a brief',()=>{
  for(const request of ['请不要保存本次任务。检查预算细节','请核实口令 password=PRIVATE','请阅读 https://internal.invalid/PRIVATE 了解细节']){
    assert.doesNotMatch(branchBrief({request,label:'worker'}).task,/PRIVATE|internal|检查预算细节/)
  }
})
