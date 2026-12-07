"use client";

import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CircleDot,
  Diamond,
  Eye,
  EyeOff,
  Link2,
  Lock,
  Plus,
  Repeat2,
  RotateCcw,
  Sparkles,
  Trash2,
  Unlink,
} from "lucide-react";
import { fmtTime, type TimelineItem } from "@/lib/quick";
import {
  BLEND_MODES,
  COUNTER_EFFECTS,
  EFFECTS,
  INTERPOLATIONS,
  KEYFRAME_PROPERTIES,
  TRANSITIONS,
  type BlendMode,
  type CounterEffect,
  type EffectType,
  type Interpolation,
  type KeyframeProperty as KProperty,
  type TransitionType,
} from "@/lib/editor/effects";
import { buildCounterKeyframes } from "@/lib/editor/counter";
import type {
  ClipEffect,
  EditorAction,
  EditorCore,
  EditorElement,
  Keyframe,
  SegmentFX,
  Transition,
} from "@/lib/editor/types";
import { IconButton, NumberRow, Section, Segmented, SliderRow } from "./ui";

const uid = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

/* ------------------------------------------------------------------ effects */

export function EffectsSection({
  targetId,
  effects = [],
  onAction,
}: {
  targetId: string;
  effects?: ClipEffect[];
  onAction: (action: EditorAction) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(effects.length > 0);

  const set = (next: ClipEffect[]) => onAction({ type: "setEffects", targetId, effects: next });
  const patch = (id: string, value: Partial<ClipEffect>) =>
    set(effects.map((effect) => (effect.id === id ? { ...effect, ...value } : effect)));
  const move = (index: number, dir: -1 | 1) => {
    const next = [...effects];
    const to = index + dir;
    if (to < 0 || to >= next.length) return;
    [next[index], next[to]] = [next[to], next[index]];
    set(next);
  };

  return (
    <Section
      title={`Effects${effects.length ? ` · ${effects.length}` : ""}`}
      open={open}
      onOpenChange={setOpen}
      right={
        <button
          type="button"
          className="icon-btn"
          title="Add effect"
          aria-label="Add effect"
          onClick={() => {
            setOpen(true);
            setAdding((v) => !v);
          }}
        >
          <Plus size={11} />
        </button>
      }
    >
      {adding && (
        <div className="grid grid-cols-2 gap-1 border border-line bg-surface p-1.5" role="group" aria-label="Choose effect">
          {EFFECTS.map((effect) => (
            <button
              key={effect.id}
              type="button"
              title={effect.description}
              className="chip !justify-start !text-[10px]"
              onClick={() => {
                set([
                  ...effects,
                  {
                    id: uid("fx"),
                    type: effect.id as EffectType,
                    enabled: true,
                    intensity: 0.5,
                    params: {},
                  },
                ]);
                setAdding(false);
              }}
            >
              <Sparkles size={10} /> {effect.label}
            </button>
          ))}
        </div>
      )}
      {effects.length === 0 && !adding && (
        <p className="text-[10px] leading-relaxed text-secondary">
          Add an effect to build a stack. Effects apply in order and can be animated with keyframes.
        </p>
      )}
      {effects.map((effect, index) => (
        <div key={effect.id} className="border border-line bg-surface p-2">
          <div className="flex items-center gap-1.5">
            <IconButton
              icon={effect.enabled ? <Eye size={12} /> : <EyeOff size={12} />}
              label={effect.enabled ? `Disable ${effect.type}` : `Enable ${effect.type}`}
              onClick={() => patch(effect.id, { enabled: !effect.enabled })}
            />
            <span className="flex-1 truncate text-[11px] font-medium capitalize">{effect.type}</span>
            <IconButton icon={<ArrowUp size={11} />} label="Move effect up" onClick={() => move(index, -1)} disabled={index === 0} />
            <IconButton icon={<ArrowDown size={11} />} label="Move effect down" onClick={() => move(index, 1)} disabled={index === effects.length - 1} />
            <IconButton
              icon={<Trash2 size={11} />}
              label={`Remove ${effect.type}`}
              onClick={() => set(effects.filter((item) => item.id !== effect.id))}
            />
          </div>
          <div className="mt-2">
            <SliderRow
              label="Intensity"
              value={effect.intensity}
              min={0}
              max={1}
              step={0.01}
              display={`${Math.round(effect.intensity * 100)}%`}
              disabled={!effect.enabled}
              onChange={(value) => patch(effect.id, { intensity: value })}
            />
          </div>
        </div>
      ))}
    </Section>
  );
}

/* ---------------------------------------------------------------- counters */

/**
 * Build an animated number on this element: one batch of real keyframes, so it
 * is one undo step and shows up on the timeline like any other animation.
 */
export function CounterSection({
  element,
  keyframes,
  playhead,
  duration,
  onAction,
}: {
  element: EditorElement;
  keyframes: Keyframe[];
  playhead: number;
  /** Project length, so the default window stays inside the cut. */
  duration: number;
  onAction: (action: EditorAction) => void;
}) {
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(10);
  const [seconds, setSeconds] = useState(4);
  const [effect, setEffect] = useState<CounterEffect>("pop");
  const counting = keyframes.some((k) => k.targetId === element.id && k.property === "counter");
  const start = Math.max(0, playhead);
  const end = Math.min(Math.max(start + seconds, start + 0.5), Math.max(start + 0.5, duration));

  return (
    <Section title="Counter" defaultOpen={counting}>
      <p className="text-[10px] leading-relaxed text-secondary">
        Animate the digits of this element as real keyframes — a counting number on screen, with a pop, slam or glow on every step.
      </p>
      <div className="grid grid-cols-3 gap-1.5">
        <label className="block">
          <span className="label">From</span>
          <input
            type="number"
            className="field !px-1 text-right font-mono text-[10px]"
            value={from}
            step={1}
            onChange={(e) => setFrom(Number(e.target.value))}
            aria-label="Count from"
          />
        </label>
        <label className="block">
          <span className="label">To</span>
          <input
            type="number"
            className="field !px-1 text-right font-mono text-[10px]"
            value={to}
            step={1}
            onChange={(e) => setTo(Number(e.target.value))}
            aria-label="Count to"
          />
        </label>
        <label className="block">
          <span className="label">Seconds</span>
          <input
            type="number"
            className="field !px-1 text-right font-mono text-[10px]"
            value={seconds}
            min={0.5}
            step={0.5}
            onChange={(e) => setSeconds(Math.max(0.5, Number(e.target.value)))}
            aria-label="Count length in seconds"
          />
        </label>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-secondary">Effect</span>
        <Segmented<CounterEffect>
          label="Counter effect"
          value={effect}
          onChange={setEffect}
          options={COUNTER_EFFECTS.map((item) => ({ value: item.id, label: item.label }))}
        />
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <label className="block">
          <span className="label">Prefix</span>
          <input
            type="text"
            className="field !px-1 text-[10px]"
            value={element.counter?.prefix ?? ""}
            maxLength={4}
            onChange={(e) =>
              onAction({ type: "updateElement", id: element.id, patch: { counter: { ...element.counter, prefix: e.target.value.slice(0, 4) } } })
            }
            aria-label="Counter prefix"
          />
        </label>
        <label className="block">
          <span className="label">Suffix</span>
          <input
            type="text"
            className="field !px-1 text-[10px]"
            value={element.counter?.suffix ?? ""}
            maxLength={4}
            onChange={(e) =>
              onAction({ type: "updateElement", id: element.id, patch: { counter: { ...element.counter, suffix: e.target.value.slice(0, 4) } } })
            }
            aria-label="Counter suffix"
          />
        </label>
      </div>
      <button
        type="button"
        className="btn btn-outline w-full"
        disabled={from === to}
        onClick={() => {
          // Replacing a count must not stack frames on the old one.
          const doomed = keyframes
            .filter(
              (k) =>
                k.targetId === element.id &&
                (k.property === "counter" ||
                  ((k.property === "scale" || k.property === "brightness") && k.time >= start - 0.05 && k.time <= end + 0.4)),
            )
            .map((k) => k.id);
          const nextStart = Math.min(element.start, start);
          onAction({
            type: "batch",
            actions: [
              { type: "updateElement", id: element.id, patch: { counter: element.counter ?? {}, start: nextStart, duration: Math.max(element.duration, end - nextStart) } },
              ...(doomed.length ? [{ type: "removeKeyframes" as const, ids: doomed }] : []),
              ...buildCounterKeyframes({ targetId: element.id, from, to, start, end, effect }).map((keyframe) => ({
                type: "addKeyframe" as const,
                keyframe,
              })),
            ],
          });
        }}
      >
        <Diamond size={11} /> {counting ? "Rebuild the count" : "Add the count"} at {fmtTime(start)}
      </button>
      {counting && (
        <button
          type="button"
          className="btn btn-outline w-full"
          onClick={() =>
            onAction({
              type: "removeKeyframes",
              ids: keyframes.filter((k) => k.targetId === element.id && k.property === "counter").map((k) => k.id),
            })
          }
        >
          <Trash2 size={11} /> Remove the count
        </button>
      )}
    </Section>
  );
}

/* ---------------------------------------------------------------- keyframes */

export function KeyframesSection({
  targetId,
  keyframes,
  playhead,
  onAction,
  onSeek,
}: {
  targetId: string;
  keyframes: Keyframe[];
  playhead: number;
  onAction: (action: EditorAction) => void;
  onSeek: (time: number) => void;
}) {
  const [property, setProperty] = useState<KProperty>("opacity");
  const [value, setValue] = useState(1);
  const mine = keyframes
    .filter((frame) => frame.targetId === targetId)
    .sort((a, b) => a.time - b.time);

  return (
    <Section title={`Keyframes${mine.length ? ` · ${mine.length}` : ""}`} defaultOpen={mine.length > 0}>
      <div className="grid grid-cols-[1fr_auto] gap-1.5">
        <label className="block">
          <span className="label">Property</span>
          <select
            className="field !text-[10px]"
            value={property}
            onChange={(e) => {
              const next = e.target.value as KProperty;
              setProperty(next);
              const meta = KEYFRAME_PROPERTIES.find((p) => p.id === next);
              setValue(meta ? (meta.min + meta.max) / 2 : 1);
            }}
            aria-label="Keyframe property"
          >
            {KEYFRAME_PROPERTIES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">Value</span>
          <input
            type="number"
            className="field !w-[64px] !px-1 text-right font-mono text-[10px]"
            value={Number(value.toFixed(2))}
            step={KEYFRAME_PROPERTIES.find((p) => p.id === property)?.step ?? 0.01}
            onChange={(e) => setValue(Number(e.target.value))}
            aria-label="Keyframe value"
          />
        </label>
      </div>
      <button
        type="button"
        className="btn btn-outline w-full"
        onClick={() =>
          onAction({
            type: "addKeyframe",
            keyframe: {
              id: uid("kf"),
              targetId,
              property,
              time: Math.max(0, playhead),
              value,
              interpolation: "linear",
            },
          })
        }
      >
        <Diamond size={11} /> Add keyframe at {fmtTime(playhead)}
      </button>
      {mine.length === 0 && (
        <p className="text-[10px] leading-relaxed text-secondary">
          Keyframes animate properties over time. Move the playhead, add a frame, then change the value at another time.
        </p>
      )}
      <div className="space-y-1" role="list" aria-label="Keyframes">
        {mine.map((frame) => (
          <div key={frame.id} className="border border-line bg-surface p-1.5" role="listitem">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                className="font-mono text-[10px] text-secondary hover:text-ink"
                title="Go to keyframe"
                onClick={() => onSeek(frame.time)}
              >
                {fmtTime(frame.time)}
              </button>
              <span className="flex-1 truncate text-[10px]">
                {KEYFRAME_PROPERTIES.find((p) => p.id === frame.property)?.label ?? frame.property}
              </span>
              <input
                type="number"
                className="field !w-[54px] !px-1 text-right font-mono text-[10px]"
                value={Number(frame.value.toFixed(2))}
                step="0.01"
                aria-label="Keyframe value"
                onChange={(e) => onAction({ type: "updateKeyframe", id: frame.id, patch: { value: Number(e.target.value) } })}
              />
              <IconButton
                icon={<Trash2 size={11} />}
                label="Remove keyframe"
                onClick={() => onAction({ type: "removeKeyframe", id: frame.id })}
              />
            </div>
            <div className="mt-1 flex items-center gap-1.5">
              <select
                className="field !text-[11px]"
                value={frame.interpolation}
                aria-label="Interpolation"
                onChange={(e) =>
                  onAction({ type: "updateKeyframe", id: frame.id, patch: { interpolation: e.target.value as Interpolation } })
                }
              >
                {INTERPOLATIONS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-outline btn-xs !px-1.5"
                onClick={() => onAction({ type: "updateKeyframe", id: frame.id, patch: { time: Math.max(0, playhead) } })}
                title="Move keyframe to playhead"
              >
                <CircleDot size={10} /> Here
              </button>
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

/* --------------------------------------------------------------- transitions */

export function TransitionSection({
  core,
  item,
  onAction,
}: {
  core: EditorCore;
  item: TimelineItem;
  onAction: (action: EditorAction) => void;
}) {
  const transition = core.transitions.find((t) => t.toId === item.seg.id) ?? null;

  return (
    <Section title="Transition in" defaultOpen={Boolean(transition)}>
      <div className="grid grid-cols-4 gap-1">
        {TRANSITIONS.map((kind) => (
          <button
            key={kind.id}
            type="button"
            title={kind.label}
            aria-pressed={transition?.type === kind.id}
            className={`chip !justify-center !px-0 !text-[10px] ${transition?.type === kind.id ? "!border-ink !text-ink" : ""}`}
            onClick={() =>
              onAction({
                type: "addTransition",
                transition: transition
                  ? { ...transition, type: kind.id as TransitionType, enabled: true }
                  : {
                      id: uid("tr"),
                      fromId: core.segments[item.index - 1]?.id ?? null,
                      toId: item.seg.id,
                      type: kind.id as TransitionType,
                      duration: 0.4,
                      params: {},
                    },
              })
            }
          >
            {kind.label}
          </button>
        ))}
      </div>
      {transition && (
        <>
          {transition.enabled === false && (
            <p className="text-[10px] leading-relaxed text-secondary">
              Recorded from the reference, inactive so its frames stay exact. Enable to apply it.
            </p>
          )}
          <button
            type="button"
            aria-pressed={transition.enabled !== false}
            className={`chip w-full !justify-center !text-[10px] ${transition.enabled === false ? "" : "!border-ink !text-ink"}`}
            onClick={() =>
              onAction({
                type: "updateTransition",
                id: transition.id,
                patch: { enabled: transition.enabled === false },
              })
            }
          >
            {transition.enabled === false ? "Enable transition" : "Transition active"}
          </button>
          <SliderRow
            label="Duration"
            value={transition.duration}
            min={0.05}
            max={2}
            step={0.05}
            display={`${transition.duration.toFixed(2)}s`}
            onChange={(duration) => onAction({ type: "updateTransition", id: transition.id, patch: { duration } })}
          />
          <button
            type="button"
            className="btn btn-outline w-full !text-danger"
            onClick={() => onAction({ type: "removeTransition", id: transition.id })}
          >
            <Trash2 size={11} /> Remove transition
          </button>
        </>
      )}
    </Section>
  );
}

/* -------------------------------------------------------------------- flags */

export function FlagsSection({
  targetId,
  fx,
  onAction,
}: {
  targetId: string;
  fx: SegmentFX;
  onAction: (action: EditorAction) => void;
}) {
  const flag = (patch: Partial<SegmentFX>) => onAction({ type: "setSegmentFlags", id: targetId, patch });
  return (
    <Section title="Clip options" defaultOpen={false}>
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          className={`chip !justify-start ${fx.locked ? "!border-ink !text-ink" : ""}`}
          aria-pressed={Boolean(fx.locked)}
          onClick={() => flag({ locked: !fx.locked })}
        >
          <Lock size={11} /> Locked
        </button>
        <button
          type="button"
          className={`chip !justify-start ${fx.reverse ? "!border-ink !text-ink" : ""}`}
          aria-pressed={Boolean(fx.reverse)}
          onClick={() => onAction({ type: "setSegmentFlags", id: targetId, patch: { reverse: !fx.reverse } })}
        >
          <RotateCcw size={11} /> Reverse
        </button>
        <button
          type="button"
          className={`chip !justify-start ${fx.loop ? "!border-ink !text-ink" : ""}`}
          aria-pressed={Boolean(fx.loop)}
          onClick={() => onAction({ type: "setSegmentFlags", id: targetId, patch: { loop: !fx.loop } })}
        >
          <Repeat2 size={11} /> Loop
        </button>
        <button
          type="button"
          className={`chip !justify-start ${fx.linkId ? "!border-ink !text-ink" : ""}`}
          aria-pressed={Boolean(fx.linkId)}
          onClick={() => onAction({ type: "setSegmentFlags", id: targetId, patch: { linkId: fx.linkId ? undefined : uid("link") } })}
        >
          {fx.linkId ? <Link2 size={11} /> : <Unlink size={11} />} Link
        </button>
        <button
          type="button"
          className={`chip !justify-start ${fx.freeze ? "!border-ink !text-ink" : ""}`}
          aria-pressed={Boolean(fx.freeze)}
          onClick={() => flag({ freeze: !fx.freeze })}
        >
          Freeze frame
        </button>
      </div>
      <label className="block">
        <span className="label">Blend mode</span>
        <select
          className="field !text-[10px]"
          value={fx.blend ?? "normal"}
          onChange={(e) => onAction({ type: "setSegmentFlags", id: targetId, patch: { blend: e.target.value as BlendMode } })}
          aria-label="Blend mode"
        >
          {BLEND_MODES.map((mode) => (
            <option key={mode.id} value={mode.id}>
              {mode.label}
            </option>
          ))}
        </select>
      </label>
      <NumberRow
        label="Speed ramp from"
        value={fx.speedRamp?.start ?? fx.speed ?? 1}
        min={0.25}
        max={4}
        step={0.05}
        onChange={(start) =>
          onAction({
            type: "setSegmentFlags",
            id: targetId,
            patch: { speedRamp: { start, end: fx.speedRamp?.end ?? fx.speed ?? 1 } },
          })
        }
      />
      <NumberRow
        label="Speed ramp to"
        value={fx.speedRamp?.end ?? fx.speed ?? 1}
        min={0.25}
        max={4}
        step={0.05}
        onChange={(end) =>
          onAction({
            type: "setSegmentFlags",
            id: targetId,
            patch: { speedRamp: { start: fx.speedRamp?.start ?? fx.speed ?? 1, end } },
          })
        }
      />
      {fx.speedRamp && (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-secondary">Speed curve</span>
            <Segmented<"montage" | "hero" | "bullet">
              label="Speed ramp curve"
              value={fx.rampCurve ?? "montage"}
              onChange={(rampCurve) => flag({ rampCurve })}
              options={[
                { value: "montage", label: "Montage" },
                { value: "hero", label: "Hero" },
                { value: "bullet", label: "Bullet" },
              ]}
            />
          </div>
          <button type="button" className="btn btn-outline w-full" onClick={() => onAction({ type: "setSegmentFlags", id: targetId, patch: { speedRamp: undefined } })}>
            Remove speed ramp
          </button>
        </>
      )}
      <div className="flex flex-wrap gap-1">
        <button type="button" className="btn btn-outline btn-xs" onClick={() => onAction({ type: "rippleDelete", id: targetId })}>
          Ripple delete
        </button>
        <button type="button" className="btn btn-outline btn-xs" onClick={() => onAction({ type: "rollEdit", id: targetId, delta: 0.1 })}>
          Roll +
        </button>
        <button type="button" className="btn btn-outline btn-xs" onClick={() => onAction({ type: "slipEdit", id: targetId, delta: 0.1 })}>
          Slip +
        </button>
      </div>
    </Section>
  );
}
