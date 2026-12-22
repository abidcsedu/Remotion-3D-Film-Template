import { useLayoutEffect, useRef, useState } from "react";
import { cancelRender, continueRender, delayRender, useCurrentFrame, useVideoConfig } from "remotion";
import { World } from "./engine/World";

/**
 * A WebGL canvas redrawn from scratch for whatever frame Remotion asks for.
 * Remotion may request frames in any order and on several tabs at once, so the World
 * must never carry state from one frame to the next: render(t) is all it gets.
 */
export const Stage: React.FC = () => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const canvas = useRef<HTMLCanvasElement>(null);
  const world = useRef<World | null>(null);
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const [handle] = useState(() => delayRender("Building the WebGL world"));

  useLayoutEffect(() => {
    try {
      world.current = new World(canvas.current!, width, height);
      world.current.render(frameRef.current / fps, frameRef.current);
      continueRender(handle);
    } catch (err) {
      cancelRender(err as Error);
    }
    return () => {
      world.current?.dispose();
      world.current = null;
    };
  }, [handle, width, height, fps]);

  useLayoutEffect(() => {
    try {
      world.current?.render(frame / fps, frame);
    } catch (err) {
      cancelRender(err as Error);
    }
  }, [frame, fps]);

  return <canvas ref={canvas} width={width} height={height} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />;
};
