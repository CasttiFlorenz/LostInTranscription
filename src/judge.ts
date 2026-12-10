export interface Fact {
  name: string;
  expected: string;
  variants: Record<string,string[]>;
}
export interface Prompt { text:string; facts:Fact[] }

function scene(text:string, clues:string[][]):Prompt{
  return {text,facts:clues.map(([name,expected,...aliases])=>({name,expected,variants:{[expected]:[expected,...aliases]}}))};
}
export const prompts:Prompt[]=[
  scene("宫廷玉液酒，一百八一杯。",[["出处","宫廷","宮廷"],["酒名","玉液酒"],["价钱","一百八","180","一百八十","百八"],["单位","一杯","1杯"]]),
  scene("大锤八十，小锤四十。",[["工具","大锤","大錘"],["大锤价","八十","80"],["小锤价","四十","40"]]),
  scene("小样儿，穿上马甲我就不认识你了？",[["称呼","小样","小樣"],["衣服","马甲","馬甲"],["反问","认识","認識"]]),
  scene("要啥自行车？",[["反问","要啥","要什么","要啥子"],["东西","自行车","自行車","单车","單車"]]),
  scene("拐一年，摇一年，缘分啊！",[["动作一","拐"],["动作二","摇","搖"],["感叹","缘分","緣分"]]),
  scene("八百标兵奔北坡，北坡炮兵并排跑。",[["标兵", "标兵"], ["炮兵", "炮兵"]]),
  scene("四是四，十是十，十四是十四，四十是四十。",[["十四", "十四"], ["四十", "四十"]]),
  scene("扁担长，板凳宽，扁担没有板凳宽。",[["扁担", "扁担"], ["板凳", "板凳"]]),
  scene("吃葡萄不吐葡萄皮，不吃葡萄倒吐葡萄皮。",[["葡萄", "葡萄"], ["吐", "吐"]]),
  scene("红鲤鱼与绿鲤鱼与驴。",[["红鲤鱼", "红鲤鱼"], ["绿鲤鱼", "绿鲤鱼"], ["驴", "驴"]]),
  scene("黑化肥发灰，灰化肥发黑。",[["黑化肥", "黑化肥"], ["灰化肥", "灰化肥"]]),
  scene("牛郎恋刘娘，刘娘念牛郎。",[["牛郎", "牛郎"], ["刘娘", "刘娘"]]),
  scene("粉红墙上画凤凰，凤凰画在粉红墙。",[["粉红墙", "粉红墙"], ["凤凰", "凤凰"]]),
  scene("哥挎瓜筐过宽沟，瓜滚筐空哥怪沟。",[["瓜筐", "瓜筐"], ["宽沟", "宽沟"]]),
  scene("南边来个瘸子，手里托着碟子。",[["瘸子", "瘸子"], ["碟子", "碟子"]]),
  scene("出东门，过大桥，大桥底下一树枣。",[["东门", "东门"], ["大桥", "大桥"], ["枣", "枣"]]),
  scene("山前有个严圆眼，山后有个严眼圆。",[["严圆眼", "严圆眼"], ["严眼圆", "严眼圆"]]),
  scene("白石塔，白石搭，白石搭白塔，白塔白石搭。",[["白石", "白石"], ["白塔", "白塔"]]),
  scene("门口吊刀，刀倒吊着。",[["吊刀", "吊刀"], ["倒吊", "倒吊"]]),
  scene("大兔子肚子大，小兔子肚子小。",[["兔子", "兔子"], ["肚子", "肚子"]]),
  scene("长虫围着砖堆转，转完砖堆钻砖缝。",[["长虫", "长虫"], ["砖堆", "砖堆"], ["砖缝", "砖缝"]]),
  scene("妈妈骑马，马慢妈妈骂马。",[["妈妈", "妈妈"], ["骑马", "骑马"], ["骂马", "骂马"]]),
  scene("七巷一个漆匠，西巷一个锡匠。",[["七巷", "七巷"], ["漆匠", "漆匠"], ["锡匠", "锡匠"]]),
  scene("老龙恼怒闹老农，老农恼怒闹老龙。",[["老龙", "老龙"], ["老农", "老农"]]),
  scene("清早去提水，铁桶碰铜桶，铜桶套铁桶。",[["铁桶", "铁桶"], ["铜桶", "铜桶"]])
];
prompts[0].facts[2].variants["一百六"]=["一百六","160","一百六十"];
function extract(text:string,fact:Fact){
  const normalized=text.normalize("NFKC").replace(/\s/g,"");
  // More specific expressions such as 不见 take precedence over 见.
  let value:string|null=null, longest=0;
  for(const [canonical,forms] of Object.entries(fact.variants)){
    for(const form of forms)if(form.length>longest && normalized.includes(form)){
      value=canonical;longest=form.length;
    }
  }
  return value;
}
export function judge(prompt:Prompt, transcripts:string[]){
  let previous=prompt.facts.map(f=>f.expected as string|null);
  const changed=new Set<string>();
  return transcripts.map((text,index)=>{
    const facts=prompt.facts.map((fact,i)=>{
      const actual=extract(text,fact), retained=actual===fact.expected;
      const firstChange=!retained&&!changed.has(fact.name);
      if(firstChange)changed.add(fact.name);
      return {name:fact.name,expected:fact.expected,previous:previous[i],actual,retained,firstChange};
    });
    const measurable=facts.filter(f=>f.previous!==null);
    const faithful=measurable.filter(f=>f.actual===f.previous).length;
    previous=facts.map(f=>f.actual);
    return {round:index+1,text,source:index?transcripts[index-1]:prompt.text,
      retained:facts.filter(f=>f.retained).length,total:facts.length,faithful,measurable:measurable.length,facts};
  });
}
export function mandarinResult(prompt:Prompt,text:string){
  // Replace only known equivalents. Preserve unmarked details and unknown words verbatim.
  const forms=new Map<string,string>();
  for(const fact of prompt.facts){
    for(const [canonical,variants] of Object.entries(fact.variants)){
      for(const variant of variants)if(!forms.has(variant))forms.set(variant,canonical);
    }
  }
  const keys=[...forms.keys()].sort((a,b)=>b.length-a.length);
  const source=text.normalize("NFKC");
  let normalized="";
  for(let i=0;i<source.length;){
    const match=keys.find(k=>source.startsWith(k,i));
    normalized+=match?forms.get(match):source[i];
    i+=match?.length??1;
  }
  return normalized;
}
