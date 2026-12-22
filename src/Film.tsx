import { Audio } from "@remotion/media";
import { AbsoluteFill, staticFile } from "remotion";
import { Stage } from "./Stage";
import { Title } from "./Title";

/** The film: the 3D world, the text over it, and the score. */
export const Film: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: "black" }}>
    <Stage />
    <Title />
    <Audio src={staticFile("score.wav")} />
  </AbsoluteFill>
);
