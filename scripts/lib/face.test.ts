import { describe, expect, test } from "bun:test";
import { EYE_LINE, faceFrom, layoutFor, type Face } from "./face";
import { HEIGHT, WIDTH } from "./compose";

/** Where a point of the clip ends up on screen after the reframe. */
const onScreen = (face: Face, p: [number, number]) => {
  const { frame } = layoutFor(face);
  if (!frame) return [p[0] * WIDTH, p[1] * HEIGHT];
  const [ox, oy] = frame.origin;
  return [ox + frame.scale * (p[0] * WIDTH - ox), oy + frame.scale * (p[1] * HEIGHT - oy)];
};

describe("faceFrom", () => {
  test("takes the middle value of each measure and ignores frames with no face", () => {
    const face = faceFrom([
      { eyes: [0.5, 0.3], chin: 0.45, top: 0.12, width: 0.3 },
      null,
      { eyes: [0.52, 0.32], chin: 0.47, top: 0.14, width: 0.32 },
      { eyes: [0.9, 0.9], chin: 0.99, top: 0.8, width: 0.1 },
    ]);
    expect(face).toEqual({ eyes: [0.52, 0.32], chin: 0.47, top: 0.14, width: 0.3 });
  });

  test("no face in most frames means no face", () => {
    expect(faceFrom([null, null, { eyes: [0.5, 0.3], chin: 0.45, top: 0.12, width: 0.3 }])).toBeUndefined();
  });
});

describe("layoutFor", () => {
  test("a face already on the eye line is left alone; captions go under the chin, emojis above the head", () => {
    const face: Face = { eyes: [0.5, EYE_LINE / HEIGHT], chin: 0.44, top: 0.2, width: 0.34 };
    const layout = layoutFor(face);
    expect(layout.frame).toBeUndefined();
    expect(layout.captionY).toBeGreaterThan(0.44 * HEIGHT);
    expect(layout.captionY).toBeLessThan(0.44 * HEIGHT + 160);
    expect(layout.emoji).toBe("zone");
    expect(layout.emojiY!).toBeGreaterThan(168);
    expect(layout.emojiY!).toBeLessThan(0.2 * HEIGHT);
  });

  test("a small face low in the frame is zoomed in until the eyes sit on the eye line, with no edge showing", () => {
    const face: Face = { eyes: [0.42, 0.45], chin: 0.55, top: 0.36, width: 0.18 };
    const { frame } = layoutFor(face);
    expect(frame!.scale).toBeGreaterThan(1);
    const [x, y] = onScreen(face, face.eyes);
    expect(Math.abs(y - EYE_LINE)).toBeLessThan(2);
    expect(Math.abs(x - WIDTH / 2)).toBeLessThan(2);
    // The scaled picture still covers the whole frame.
    expect(frame!.origin[0]).toBeGreaterThanOrEqual(0);
    expect(frame!.origin[0]).toBeLessThanOrEqual(WIDTH);
    expect(frame!.origin[1]).toBeGreaterThanOrEqual(0);
    expect(frame!.origin[1]).toBeLessThanOrEqual(HEIGHT);
  });

  test("the zoom is capped; the eyes then get as close to the line as the cap allows", () => {
    const face: Face = { eyes: [0.5, 0.9], chin: 0.97, top: 0.84, width: 0.1 };
    const { frame } = layoutFor(face);
    expect(frame!.scale).toBeLessThanOrEqual(1.6);
    expect(frame!.origin[1]).toBeLessThanOrEqual(HEIGHT);
  });

  test("a tight space above the head gets a smaller emoji", () => {
    const face: Face = { eyes: [0.5, EYE_LINE / HEIGHT], chin: 0.44, top: 0.16, width: 0.34 };
    const layout = layoutFor(face);
    expect(layout.emoji).toBe("zone");
    expect(layout.emojiSize!).toBeLessThan(133);
    expect(layout.emojiY! + layout.emojiSize! / 2).toBeLessThanOrEqual(0.16 * HEIGHT);
  });

  test("with no room above the head, emojis go under the caption, in the hands' space", () => {
    const face: Face = { eyes: [0.5, EYE_LINE / HEIGHT], chin: 0.47, top: 0.12, width: 0.34 };
    const layout = layoutFor(face);
    expect(layout.emoji).toBe("zone");
    expect(layout.emojiY!).toBeGreaterThan(layout.captionY + 70);
    expect(layout.emojiY!).toBeLessThan(1330);
  });

  test("a close-up with room nowhere puts emojis beside the caption, and captions never go below the safe line", () => {
    const face: Face = { eyes: [0.5, EYE_LINE / HEIGHT], chin: 0.75, top: 0.05, width: 0.7 };
    const layout = layoutFor(face);
    expect(layout.emoji).toBe("beside");
    expect(layout.captionY).toBeLessThanOrEqual(1270);
  });
});
