import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export function dataIdentity(dir){
 let canonical=path.resolve(dir)
 try{canonical=fs.realpathSync.native(canonical)}catch{}
 if(process.platform==='win32')canonical=canonical.toLowerCase()
 return createHash('sha256').update(canonical).digest('hex')
}
