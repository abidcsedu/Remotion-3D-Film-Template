import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { DURATION } from "./engine/sync";
import { clamp, outCubic } from "./engine/timeline";

const FONT = '"Avenir Next", "Helvetica Neue", Arial, sans-serif';
const INK = "rgb(255, 244, 232)";

/** 0..1 visibility for the span a..b, with soft edges. */
const span = (t: number, a: number, b: number, edge = 0.6) => clamp((t - a) / edge) * clamp((b - t) / edge);

/** Text over the picture. It is plain React, timed from the same t as the 3D world. */
export const Title: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const title = span(t, 0.7, 3.6, 0.7);
  const end = span(t, 10.2, DURATION + 1, 0.6);
  const rise = (a: number) => 24 * (1 - outCubic(clamp((t - a) / 1.2)));

  return (
    <AbsoluteFill style={{ fontFamily: FONT, color: INK, alignItems: "center", justifyContent: "flex-end", paddingBottom: 70 }}>
      <div style={{ opacity: title, transform: `translateY(${rise(0.7)}px)`, textAlign: "center" }}>
        <div style={{ fontSize: 104, fontWeight: 200, letterSpacing: "0.55em", marginRight: "-0.55em" }}>PULSE</div>
        <div style={{ fontSize: 26, fontWeight: 400, letterSpacing: "0.3em", opacity: 0.7, marginTop: 18 }}>AN EXAMPLE FILM</div>
      </div>
      <div style={{ position: "absolute", bottom: 120, fontSize: 30, fontWeight: 400, letterSpacing: "0.12em", opacity: end * 0.85 }}>
        Edit audio/score.py, then src/engine/director.ts
      </div>
    </AbsoluteFill>
  );
};
