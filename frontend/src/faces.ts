export type Face = { name: string; colors: Record<string, string>; rows: string[] };

/** Our own drawings of the nine default characters, one letter per pixel. */
export const FACES: Face[] = [
  {
    name: "Steve",
    colors: { H: "#4a3020", h: "#5e3f2a", S: "#c68f6b", N: "#a8714f", W: "#ffffff", E: "#4b53b8", M: "#8a4a3c", B: "#6b442e" },
    rows: [
      "HHHHHHHH",
      "HHhHHHhH",
      "HSSSSSSH",
      "SSSSSSSS",
      "SWESSEWS",
      "SSSNNSSS",
      "SSBMMBSS",
      "SSBBBBSS",
    ],
  },
  {
    name: "Alex",
    colors: { H: "#d9772b", h: "#b85c1c", S: "#f3d3b5", W: "#ffffff", E: "#3f8f4f", M: "#c4665c" },
    rows: [
      "HHHHHHHH",
      "HHHHHhHH",
      "HHHHhSSH",
      "HHhSSSSS",
      "HWESSEWS",
      "HSSSSSSS",
      "HhSMMSSS",
      "HHSSSSSS",
    ],
  },
  {
    name: "Ari",
    colors: { H: "#6b3f26", h: "#4f2d1a", S: "#eab994", P: "#e2907c", W: "#ffffff", E: "#33201a", M: "#b5584e" },
    rows: [
      "HHHhhHHH",
      "HHHSSHHH",
      "HHSSSSHH",
      "HSSSSSSH",
      "SWESSEWS",
      "SPSSSSPS",
      "SSSMMSSS",
      "SSSSSSSS",
    ],
  },
  {
    name: "Efe",
    colors: { H: "#8a4fc4", h: "#6a37a0", S: "#d9a27a", W: "#ffffff", E: "#5b2a94", M: "#9c5247" },
    rows: [
      "HHHHHHHH",
      "HhHHHHhH",
      "HHHhhHHH",
      "HhHHHHhH",
      "HWESSEWH",
      "HSSSSSSH",
      "hSSMMSSh",
      "HHSSSSHH",
    ],
  },
  {
    name: "Kai",
    colors: { H: "#f0cf6a", h: "#cfa53f", S: "#bd7f55", W: "#ffffff", E: "#245f94", M: "#7d4030" },
    rows: [
      "HhHHhHHh",
      "HHHHHHHH",
      "hHSHHSHh",
      "SHSSHSSS",
      "SWESSEWS",
      "SSSSSSSS",
      "SSMWWMSS",
      "SSSSSSSS",
    ],
  },
  {
    name: "Makena",
    colors: { H: "#33272c", h: "#54424a", S: "#8d583b", W: "#ffffff", E: "#2b1712", M: "#d98275" },
    rows: [
      "HHhHHHHH",
      "HHHHHhHH",
      "HhHSSHHh",
      "HHSSSSHH",
      "HWESSEWH",
      "hSSSSSSH",
      "HSMMMMSh",
      "HHSSSSHH",
    ],
  },
  {
    name: "Noor",
    colors: { H: "#3a3244", h: "#574c66", S: "#cf9468", W: "#ffffff", E: "#5a3a1e", M: "#b8393f" },
    rows: [
      "HHHHHHHH",
      "HHShHHHH",
      "HSSShHHH",
      "HSSSShHH",
      "HWESSEWH",
      "HSSSSSHH",
      "HSSMMSHH",
      "HHSSSSHH",
    ],
  },
  {
    name: "Sunny",
    colors: { H: "#4d5159", h: "#7c818a", S: "#efc7a2", B: "#c4916a", W: "#ffffff", E: "#1f2226", M: "#b8705e" },
    rows: [
      "HHHHHHHH",
      "hHHHHHSh",
      "hHHSSSSh",
      "SBBSSBBS",
      "SWESSEWS",
      "SSSSSSSS",
      "SSSMMMSS",
      "SSSSSSSS",
    ],
  },
  {
    name: "Zuri",
    colors: { H: "#3d2c29", S: "#a0683f", N: "#84522f", W: "#ffffff", E: "#2e1a10", M: "#612720", G: "#f2c84b" },
    rows: [
      "HHHHHHHH",
      "HHHHHHHH",
      "HHSSSSHH",
      "HSSSSSSH",
      "SWESSEWS",
      "SSSNNSSS",
      "GSSMMSSG",
      "SSSSSSSS",
    ],
  },
];

/** The same player always gets the same face. */
export function faceOf(name: string): Face {
  let hash = 0;
  for (const char of name.toLowerCase()) hash = (hash * 53 + char.codePointAt(0)!) >>> 0;
  return FACES[hash % FACES.length];
}
