import {parseEnv} from "node:util";

export function withCredential(content:string,input:unknown):string{
  if(typeof input!=="string")throw Error("请粘贴百炼 API Key");
  const key=input.trim();
  if(key.startsWith("sk-sp-"))throw Error("这是订阅密钥，请换用标准百炼工作空间的 API Key");
  if(!key||/\s/.test(key))throw Error("密钥包含空白或换行，请只粘贴密钥本身");
  const name="DASHSCOPE_API_KEY";
  const entry=[key,'"'+key+'"',"'"+key+"'"].map(value=>name+"="+value)
    .find(line=>parseEnv(line)[name]===key);
  if(!entry)throw Error("密钥内容无法保存，请重新从控制台复制");
  const pattern=/^[ \t]*(?:export[ \t]+)?DASHSCOPE_API_KEY[ \t]*=.*$/gm;
  return pattern.test(content)?content.replace(pattern,()=>entry):content+(content.endsWith("\n")?"":"\n")+entry+"\n";
}
