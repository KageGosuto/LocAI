// What each license on the Create page means, in one tiny title and one plain sentence. This is a summary: the terms themselves count.
/** free: do anything. credit: free, with a duty to name the makers. limits: free for most, with conditions. personal: not for business. */
export type Use = "free" | "credit" | "limits" | "personal" | "cloud" | "unclear";
export interface License { name: string; title: string; means: string; use: Use }
const nc = "Use it for yourself, for study or for fun. You can't use it for business or to earn money.";
const l = (name: string, use: Use, title: string, means: string): License => ({ name, title, means, use });

export const licenses = {
  mit: l("MIT", "free", "Free for any use", "Anyone can use it for anything, business included. What you make is yours."),
  apache: l("Apache-2.0", "free", "Free for any use", "Anyone can use it for anything, business included. What you make is yours."),
  openmdw: l("OpenMDW-1.1", "free", "Free for any use", "An open license made for models. Anyone can use it for anything, business included."),
  nvidia: l("NVIDIA Open Model License", "limits", "Business use allowed", "Free, business included. NVIDIA sets a few conditions, such as keeping its safety limits in place."),
  ccby: l("CC BY 4.0", "credit", "Free, give credit", "Free for anything, business included, as long as you name who made the model when you share it or work based on it."),
  ccbysa: l("CC BY-SA", "credit", "Free, give credit", "Free for anything, business included. Name who made it, and share changed versions of the model under the same license."),
  funasr: l("FunASR license 1.1", "credit", "Free, give credit", "Free, business included. Name the source and the authors, and keep the model's name."),
  openrail: l("OpenRAIL", "limits", "Business use allowed", "Free, business included, but the license lists things you may not do with it, such as breaking the law or harming people."),
  stability: l("Stability AI Community License", "limits", "Free under $1M a year", "Free for people, and for businesses that earn less than $1 million a year. Larger ones need a paid license from Stability AI."),
  ltx: l("LTX-2 Community License", "limits", "Free under $10M a year", "Free for people, and for businesses that earn less than $10 million a year. Say that what you made came from AI."),
  lfm: l("LFM Open License 1.0", "limits", "Free under $10M a year", "Free for people, and for businesses that earn less than $10 million a year."),
  neutts: l("NeuTTS Open License 1.0", "limits", "Free under $5M a year", "Free for people, and for businesses that earn less than $5 million a year."),
  niagara: l("Applied Brain Research Open License 1.1", "limits", "Free under $1M a year", "Free for people, and for businesses that earn less than $1 million a year. Above that, only for research that isn't for business."),
  krea: l("Krea 2 Community License", "limits", "Free under $1M a year", "Free for people, and for businesses that earn less than $1 million a year. What you make is yours."),
  stellon: l("Stellon Labs Community License", "limits", "Business use has conditions", "Free for people. A business has to register, name the model, and stay under a limit on what it earns."),
  acemusic: l("ACE Music Community License", "limits", "Business use has conditions", "Free for people. A business has to show the ACE Music name, and conditions apply to its earnings and to services that make music."),
  fish: l("Fish Audio Community License", "limits", "Business use has conditions", "Free for people. Business use is allowed up to a limit on earnings, and services for others may need another license."),
  hunyuan: l("Tencent Hunyuan Community License", "limits", "Not for the EU, UK or South Korea", "Free for most people and businesses, but it gives no rights in the European Union, the United Kingdom or South Korea."),
  music3: l("MiniMax-Music3 Community License", "limits", "Free under $20M a year", "Free for people, and for businesses that earn less than $20 million a year. A product has to show the name MiniMax-Music3."),
  minimax: l("MiniMax H3 Community License", "limits", "Not for the US, EU, UK or South Korea", "It gives no rights at all in the United States, the European Union, the United Kingdom or South Korea."),
  flux3: l("FLUX Kommunity License", "limits", "Business use has conditions", "Free for people. The maker sets limits for business use, so read its terms before you earn money with it."),
  fluxnc: l("FLUX Non-Commercial License", "personal", "Model is non-commercial", "You can't use the model itself for business. The maker does let you use the pictures you make for any purpose, if you follow its rules on filtering and on saying they came from AI."),
  ccbync: l("CC BY-NC 4.0", "personal", "Non-commercial", `${nc} Name who made it.`),
  ccbyncsa: l("CC BY-NC-SA 4.0", "personal", "Non-commercial", `${nc} Name who made it, and share changed versions under the same license.`),
  qwen: l("Qwen Research License", "personal", "Non-commercial", nc),
  ideogram: l("Ideogram non-commercial license", "personal", "Non-commercial", nc),
  anima: l("CircleStone Labs Non-Commercial License", "personal", "Non-commercial", nc),
  breeze: l("BreezeBlue Research License", "personal", "Non-commercial", nc),
  nyra: l("nyra health Research License", "personal", "Non-commercial", `${nc} That goes for the text it writes, too.`),
  coqui: l("Coqui Public Model License", "personal", "Non-commercial", `${nc} That goes for the sound it makes, too.`),
  boson: l("Boson Research License", "personal", "Non-commercial", nc),
  fishnc: l("Fish Audio Research License", "personal", "Non-commercial", nc),
  research: l("Research license", "personal", "Non-commercial", nc),
  own: l("Its own license", "limits", "Has its own conditions", "The maker wrote its own terms. Read them before you use it for business."),
  unclear: l("Not stated", "unclear", "License not stated", "The maker doesn't say what you may do with it. Ask them before you use it for anything that matters."),
  cloud: l("Closed", "cloud", "Online service only", "It isn't given out. You can only use it over the internet, on its maker's computers, under its maker's terms."),
} satisfies Record<string, License>;
export type LicenseId = keyof typeof licenses;
