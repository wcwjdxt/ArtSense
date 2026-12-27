import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {routing} from '../lib/v2-routing.mjs'
import {createOpenAiVision} from '../lib/openai-vision.mjs'

function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'artsense-review-'))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 const vision=createOpenAiVision({root})
 const routes=routing(root,vision)
 const save=(apiConfig,roles=routes.read())=>routes.settings({action:'save',apiConfig,routes:roles})
 vision.saveConfig({baseUrl:'https://a.invalid/v1',apiKey:'test-only',defaultModel:'demo'})
 return {vision,routes,save}
}
test('角色校验失败不改变现有服务和密钥',async t=>{
 const {vision,save}=fixture(t)
 const before=vision.readConfig()
 await assert.rejects(save({baseUrl:'https://b.invalid/v1'},{}))
 assert.deepEqual(vision.readConfig(),before)
})
test('切换服务清空旧密钥，原地址可留用或清除',async t=>{
 const {vision,save}=fixture(t)
 await save({defaultModel:'other'})
 assert.equal(vision.readConfig().hasKey,true)
 await save({baseUrl:'https://b.invalid/v1'})
 assert.equal(vision.readConfig().hasKey,false)
 await save({apiKey:'new-only'})
 await save({clearKey:true})
 assert.equal(vision.readConfig().hasKey,false)
})
test('识图授权随有效模型与接收地址变更',async t=>{
 const {routes,save}=fixture(t)
 const first=(await routes.settings({action:'get'})).visionTarget
 assert.ok(first?.id)
 assert.notEqual((await save({defaultModel:'other'})).visionTarget.id,first.id)
 assert.notEqual((await save({defaultModel:'demo',baseUrl:'https://b.invalid/v1'})).visionTarget.id,first.id)
})

test('独立 API 地址无效时回退已修改的角色设置',async t=>{
 const {routes,save}=fixture(t)
 const before=routes.read()
 const next=routes.read()
 next.vision.model='different'
 await assert.rejects(save({baseUrl:'bad'},next))
 assert.deepEqual(routes.read(),before)
})
test('读图探测仅在接收方匹配时发送合成测试图，文本 OK 不能通过',async t=>{
 const {vision,routes}=fixture(t)
 const {visionTarget}=await routes.settings({action:'get'})
 let calls=0
 vision.assist=async({images})=>{
  calls++
  assert.equal(images.length,1)
  assert.equal(images[0].bytes.subarray(1,4).toString(),'PNG')
  return 'OK'
 }
 await assert.rejects(routes.settings({action:'test-vision',targetId:'old'}))
 assert.equal(calls,0)
 assert.equal((await routes.settings({action:'test-vision',targetId:visionTarget.id})).ok,false)
 assert.equal(calls,1)
})
test('显式指定数据目录时 MCP 拒绝复用其他画台，匹配时可连通',async t=>{
 const {startServer}=await import('../local.js')
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'artsense-mcp-'))
 const old={...process.env}
 const keys=['ARTSENSE_DATA_DIR','STUDIO_ADDR','COMFYUI_URL']
 process.env.ARTSENSE_DATA_DIR=root
 process.env.COMFYUI_URL='http://127.0.0.1:1'
 const server=await startServer({port:0,quiet:true})
 t.after(async()=>{
  for(const key of keys)if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key]
  await new Promise(resolve=>server.close(resolve))
  fs.rmSync(root,{recursive:true,force:true})
 })
 process.env.STUDIO_ADDR='127.0.0.1:'+server.address().port
 process.env.ARTSENSE_DATA_DIR=path.join(root,'other')
 const other=await import('../../server/mcp-server.mjs?other')
 await assert.rejects(other.handleToolCall('studio_health',{}),{code:'DATA_DIR_MISMATCH'})
 process.env.ARTSENSE_DATA_DIR=root
 const same=await import('../../server/mcp-server.mjs?same')
 const health=await same.handleToolCall('studio_health',{})
 assert.equal(health.autoStarted,false)
 const res=await fetch('http://'+process.env.STUDIO_ADDR+'/plugins/dsh-studio/health',{headers:{'x-artsense-data':'wrong'}})
 assert.equal(res.status,409)
})

test('收藏按目录隔离，多窗口增删不会回写旧快照或截断旧库',async t=>{
 const {openMemory}=await import('../lib/memory.mjs')
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'artsense-fav-'))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 const a=openMemory(root), b=openMemory(root)
 const {directory}=a.favorites({action:'favorites'})
 const ids=Array.from({length:2250},(_,i)=>String(i))
 for(let i=0;i<ids.length;i+=100)a.favorites({action:'favorites-import',directory,ids:ids.slice(i,i+100)})
 assert.equal(b.favorites({action:'favorites'}).ids.length,2250)
 a.favorites({action:'favorite-set',directory,ids:['a'],selected:true})
 b.favorites({action:'favorite-set',directory,ids:['b'],selected:true})
 a.favorites({action:'favorite-set',directory,ids:['0'],selected:false})
 b.favorites({action:'favorites-import',directory,ids:['0']})
 const result=openMemory(root).favorites({action:'favorites'}).ids
 assert.deepEqual(new Set(result),new Set([...ids.slice(1),'a','b']))
 assert.throws(()=>a.favorites({action:'favorite-set',directory:'wrong',ids:['b'],selected:false}),/目录/)
})

test('更换服务和主动清除密钥后，环境变量不再回填',async t=>{
 const keys=['STUDIO_LLM_API_KEY','STUDIO_LLM_BASE_URL']
 const old={...process.env}
 t.after(()=>{for(const key of keys)if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key]})
 process.env.STUDIO_LLM_API_KEY='from-env'
 process.env.STUDIO_LLM_BASE_URL='https://a.invalid/v1'
 const {vision,save}=fixture(t)
 await save({clearKey:true})
 assert.equal(vision.readConfig().hasKey,false)
 await save({baseUrl:'https://b.invalid/v1'})
 assert.equal(vision.readConfig().hasKey,false)
 await save({baseUrl:''})
 assert.equal(vision.readConfig().baseUrl,'')
})
