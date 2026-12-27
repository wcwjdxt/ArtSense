import fs from 'node:fs'
import path from 'node:path'
import {grayPng} from './region-png.mjs'
import {randomUUID,createHash,randomInt} from 'node:crypto'

export const roles=['admin','vision','lab','create','review']
const defaults=()=>Object.fromEntries(roles.map(role=>[role,{provider:'magpie',model:['vision','review'].includes(role)?'opendesign/deepseek-v4.1-flash-1214':'dtmaas/deepseek-v4.1-flash-1214'}]))
const token=/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/
export function validateRoutes(input){
 const routes={}
 for(const role of roles){
  const item=input?.[role]
  if(typeof item?.provider!=='string'||typeof item.model!=='string'||!token.test(item.provider)||!token.test(item.model)||item.model.includes('..')||item.model.includes('://'))throw Error('请填写 DSH 中已配置的供应商和模型标识')
  routes[role]={provider:item.provider,model:item.model}
 }
 return routes
}
export function routing(root,dshVision){
 const file=path.join(root,'studio-roles.json')
 function read(){
  if(!fs.existsSync(file))return defaults()
  if(!fs.lstatSync(file).isFile())throw Error('路由配置不是普通文件')
  return validateRoutes(JSON.parse(fs.readFileSync(file,'utf8')))
 }
 function automatic(){
  try{return fs.lstatSync(file).isFile()&&JSON.parse(fs.readFileSync(file,'utf8')).automatic===true}catch{return false}
 }
 function save(routes,enabled){
  const next=validateRoutes(routes)
  fs.mkdirSync(root,{recursive:true})
  const tmp=file+'.'+randomUUID()
  fs.writeFileSync(tmp,JSON.stringify({...next,automatic:enabled===true},null,2),{flag:'wx',mode:0o600})
  fs.renameSync(tmp,file)
 }
 async function ai({role,prompt,images=[]}){
  if(!roles.includes(role)||typeof prompt!=='string'||!prompt.trim()||prompt.length>48000||!Array.isArray(images)||images.length>4)throw Error('AI 请求不符合角色或内容限制')
  if(!dshVision?.assist)throw Error('当前未连接模型服务，请配置独立 API 或从 DSH 打开工作台')
  if(images.length&&role!=='vision')throw Error('仅参考图分析可传入图片')
  const route=read()[role]
  try{return await dshVision.assist({route,prompt,images})}catch(err){
   if(dshVision?.isStandalone&&typeof err?.message==='string'&&err.message)throw Error(err.message)
   throw Error('DSH 调用未完成，请核对所选模型的可用性、输入能力及供应商额度')
  }
 }
 function visionTarget(){
  const role=read().vision
  const config=dshVision?.readConfig?.()
  const endpoint=config?.baseUrl||''
  if(dshVision?.isStandalone&&!endpoint)return null
  const model=config?.defaultModel||role.model
  let host=role.provider
  if(endpoint){
   try{host=new URL(endpoint).host}catch{return null}
  }
  const id=createHash('sha256').update(JSON.stringify([endpoint,role.provider,model])).digest('hex')
  return {id,host,model}
 }
 async function settings(data){
  if(data?.action==='save'){
   const next=validateRoutes(data.routes)
   const previous=fs.existsSync(file)?fs.readFileSync(file):null
   save(next,data.automatic)
   try{
    if(data.apiConfig&&typeof dshVision?.saveConfig==='function')dshVision.saveConfig(data.apiConfig)
   }catch(error){
    if(previous===null)fs.unlinkSync(file)
    else{
     const tmp=file+'.'+randomUUID()
     fs.writeFileSync(tmp,previous,{flag:'wx',mode:0o600})
     fs.renameSync(tmp,file)
    }
    throw error
   }
  }else if(data?.action==='test-vision'){
   if(!data.targetId||data.targetId!==visionTarget()?.id)throw Error('识图服务已变更，请重新打开设置')
   const bits=Array.from({length:6},()=>randomInt(2))
   const pixels=Buffer.alloc(384*64)
   for(let i=0;i<pixels.length;i++)pixels[i]=bits[Math.floor(i%384/64)]*255
   const output=await ai({role:'vision',prompt:'图片从左到右等分为六个正方形，每格全黑或全白。黑色写0，白色写1，按顺序仅回答六位数字。',images:[{mime:'image/png',bytes:grayPng(384,64,pixels)}]})
   return {ok:output.trim()===bits.join('')}
  }else if(data?.action==='test'){
   const output=await ai({role:data.role,prompt:'只回答 OK，不执行任何操作。'})
   return {ok:!!output.trim()}
  }else if(data?.action!=='get')throw Error('未知设置请求')
  const inspected=typeof dshVision?.inspect==='function'?dshVision.inspect():null
  const ready=inspected?inspected.ready===true:!!dshVision?.assist
  const result={automatic:automatic(),routes:read(),ready,visionTarget:visionTarget()}
  if(dshVision?.isStandalone){
   result.standalone=true
   if(typeof dshVision.readConfig==='function')result.apiConfig=dshVision.readConfig()
  }
  return result
 }
 return {ai,settings,read,automatic,visionTarget}
}
