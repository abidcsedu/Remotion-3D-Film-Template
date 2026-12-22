import { Composition } from "remotion";
import { DURATION } from "./engine/sync";
import { Film } from "./Film";

export const FPS = 60;

// The length comes from the score (audio/score.py -> sync.json), so changing DUR there is enough.
export const Root: React.FC = () => (
  <Composition id="Film" component={Film} durationInFrames={Math.round(DURATION * FPS)} fps={FPS} width={1920} height={1080} />
);
