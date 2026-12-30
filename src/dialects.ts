import type { Dialect } from "./lineup";

// Keep the provider and archive identifiers stable across UI languages.
const names: Record<Dialect, string> = {
  普通话: "Mandarin",
  粤语: "Cantonese",
  川渝话: "Sichuanese",
  上海话: "Shanghainese",
  重庆话: "Chongqing",
  陕西话: "Shaanxi",
  云南话: "Yunnan",
  宁波话: "Ningbo",
  甘肃话: "Gansu",
};
export function dialectLabel(value?: string): string {
  return value && Object.hasOwn(names, value) ? names[value as Dialect] : (value ?? "");
}
