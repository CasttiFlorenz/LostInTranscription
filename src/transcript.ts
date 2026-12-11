import {Converter} from "opencc-js/t2cn";

const toSimplified=Converter({from:"t",to:"cn"});
export function transcriptDisplay(text:string,original=false){return original?text:toSimplified(text)}
