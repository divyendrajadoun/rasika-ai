import React from "react";
import { Composition } from "remotion";
import { KineticPop } from "./KineticPop";
import { FPS, HEIGHT, WIDTH, defaultProps, type KineticPopProps } from "./props";

/**
 * Every Remotion-rendered style. A preset routes here with `"renderer": "remotion"` and
 * `"remotion": {"composition": "<id>"}`; the length comes from the props.
 */
export const RemotionRoot: React.FC = () => (
  <Composition
    id="KineticPop"
    component={KineticPop}
    fps={FPS}
    width={WIDTH}
    height={HEIGHT}
    durationInFrames={Math.round(defaultProps.durationSec * FPS)}
    defaultProps={defaultProps}
    calculateMetadata={({ props }: { props: KineticPopProps }) => ({
      durationInFrames: Math.max(1, Math.round(props.durationSec * FPS)),
    })}
  />
);
