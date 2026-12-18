// Lightweight valid Lottie JSON animation for No Cap Delivery loading pulse & pop-up accent
export const SUPPLY_PULSE_LOTTIE = {
  v: "5.7.4",
  fr: 30,
  ip: 0,
  op: 60,
  w: 120,
  h: 120,
  nm: "NoCapPulse",
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: "OuterRing",
      sr: 1,
      ks: {
        o: {
          a: 1,
          k: [
            { t: 0, s: [80] },
            { t: 30, s: [20] },
            { t: 60, s: [80] },
          ],
        },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [60, 60, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: {
          a: 1,
          k: [
            { t: 0, s: [75, 75, 100] },
            { t: 30, s: [110, 110, 100] },
            { t: 60, s: [75, 75, 100] },
          ],
        },
      },
      shapes: [
        {
          ty: "el",
          p: { a: 0, k: [0, 0] },
          s: { a: 0, k: [88, 88] },
          nm: "Ellipse",
        },
        {
          ty: "st",
          c: { a: 0, k: [0.949, 0.275, 0.18, 1] },
          o: { a: 0, k: 100 },
          w: { a: 0, k: 5 },
          nm: "Stroke",
        },
      ],
      ip: 0,
      op: 60,
      st: 0,
    },
    {
      ddd: 0,
      ind: 2,
      ty: 4,
      nm: "InnerHex",
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: {
          a: 1,
          k: [
            { t: 0, s: [0] },
            { t: 60, s: [360] },
          ],
        },
        p: { a: 0, k: [60, 60, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      shapes: [
        {
          ty: "sr",
          sy: 2,
          pt: { a: 0, k: 6 },
          p: { a: 0, k: [0, 0] },
          r: { a: 0, k: 0 },
          or: { a: 0, k: 26 },
          os: { a: 0, k: 0 },
          nm: "Hex",
        },
        {
          ty: "fl",
          c: { a: 0, k: [0.114, 0.29, 0.208, 1] },
          o: { a: 0, k: 100 },
          nm: "Fill",
        },
      ],
      ip: 0,
      op: 60,
      st: 0,
    },
  ],
};
