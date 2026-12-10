export const cloudRegions={
  "cn-beijing":"dashscope.aliyuncs.com",
  "ap-southeast-1":"dashscope-intl.aliyuncs.com",
  "cn-hongkong":"cn-hongkong.dashscope.aliyuncs.com",
  "us-east-1":"dashscope-us.aliyuncs.com"
} as const;
export function serviceBase(region:string="cn-beijing",workspace?:string){
  if(!Object.hasOwn(cloudRegions,region))throw Error("百炼地域配置无效");
  if(workspace&&!/^[a-z0-9-]+$/i.test(workspace))throw Error("业务空间 ID 格式无效");
  return "https://"+(workspace?workspace+"."+region+".maas.aliyuncs.com":cloudRegions[region as keyof typeof cloudRegions]);
}
