import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  GlassButton,
  GlassLayer,
  GlassTabs,
  setGlassTempo,
  type GlassOptics,
  type GlassTabOption,
} from '../components/liquid-glass';
import {
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
} from '../components/liquid-glass/glass-button-group';
import { RangeSlider } from '../components/liquid-glass/controls/RangeSlider';
import { Switch } from '../components/liquid-glass/controls/Switch';
import { canGather, gatherPage } from '../components/liquid-glass/glass-gather';

export type LiquidGlassState = {
  active: boolean;
  dark: boolean;
  reducedMotion: boolean;
};

export const LiquidGlassContext = createContext<LiquidGlassState>({
  active: false,
  dark: false,
  reducedMotion: false,
});

export function useLiquidGlass(): LiquidGlassState {
  return useContext(LiquidGlassContext);
}

export function syncLiquidGlassTempo(reducedMotion: boolean) {
  setGlassTempo(reducedMotion ? 'quick' : 'default');
}

export function useFloatingGlassOptics(variant: 'bar' | 'dock' | 'popover' = 'bar'): GlassOptics {
  const { dark } = useLiquidGlass();
  return useMemo<GlassOptics>(() => {
    if (variant === 'popover') {
      return {
        bendMode: 'radial',
        bendDepth: 0.52,
        bendCurve: 10,
        saturation: 1.4,
        refraction: 0.9,
        dispersion: 0.06,
        magnify: 0,
        light: 0.55,
        cursorLight: false,
        shadow: 0,
        borderColor: '#ffffff',
        borderAlpha: dark ? 0.22 : 0.65,
        borderWidth: 1,
        outlineColor: '#000000',
        outlineAlpha: dark ? 0.35 : 0.08,
        outlineWidth: 1,
        tintColor: dark ? '#171c28' : '#ffffff',
        dark: {
          tintColor: '#171c28',
          tint: 0.78,
          borderColor: '#ffffff',
          borderAlpha: 0.22,
          outlineColor: '#000000',
          outlineAlpha: 0.35,
        },
      };
    }
    if (variant === 'dock') {
      return {
        saturation: 1.45,
        refraction: 1.15,
        dispersion: 0.18,
        mirror: 0.9,
        light: 1,
        cursorLight: true,
        shadow: 0.95,
        borderColor: '#ffffff',
        borderAlpha: dark ? 0.22 : 0.62,
        borderWidth: 1,
        outlineColor: '#000000',
        outlineAlpha: dark ? 0.30 : 0.08,
        outlineWidth: 0.8,
        tintColor: dark ? '#141924' : '#f8fafc',
        dark: {
          tintColor: '#141924',
          tint: 0.56,
          borderColor: '#ffffff',
          borderAlpha: 0.22,
          outlineColor: '#000000',
          outlineAlpha: 0.30,
        },
      };
    }
    return {
      saturation: 1.38,
      refraction: 1.05,
      dispersion: 0.14,
      mirror: 0.85,
      light: 0.95,
      cursorLight: true,
      shadow: 0.85,
      borderColor: '#ffffff',
      borderAlpha: dark ? 0.22 : 0.6,
      borderWidth: 1,
      outlineColor: '#000000',
      outlineAlpha: dark ? 0.28 : 0.08,
      outlineWidth: 0.8,
      tintColor: dark ? '#141924' : '#f8fafc',
      dark: {
        tintColor: '#141924',
        tint: 0.54,
        borderColor: '#ffffff',
        borderAlpha: 0.22,
        outlineColor: '#000000',
        outlineAlpha: 0.28,
      },
    };
  }, [dark, variant]);
}

export function LiquidGlassSurface({
  variant = 'bar',
  material = 'clear',
  blur,
  tint,
  swell = false,
  pull = false,
  live = false,
  optics,
}: {
  variant?: 'bar' | 'dock' | 'popover';
  material?: 'clear' | 'tinted';
  blur?: number;
  tint?: number;
  swell?: boolean;
  pull?: boolean;
  live?: boolean;
  optics?: GlassOptics;
}) {
  const { active, dark, reducedMotion } = useLiquidGlass();
  const baseOptics = useFloatingGlassOptics(variant);
  const mergedOptics = useMemo(
    () => (optics ? { ...baseOptics, ...optics } : baseOptics),
    [baseOptics, optics],
  );

  if (!active) return null;

  const resolvedBlur = blur ?? (variant === 'popover' ? 12 : variant === 'dock' ? 4 : 5);
  const resolvedTint = tint ?? (variant === 'popover' ? (dark ? 0.78 : 0.80) : variant === 'dock' ? (dark ? 0.56 : 0.34) : dark ? 0.54 : 0.36);

  return (
    <GlassLayer
      material={material}
      blur={resolvedBlur}
      tint={resolvedTint}
      swell={swell && !reducedMotion}
      pull={pull && !reducedMotion}
      live={live}
      optics={mergedOptics}
    />
  );
}

export function LiquidGlassTabs<T extends string>({
  options,
  value,
  onValueChange,
  ariaLabel,
  className = '',
  highlightClassName,
  size = 'sm',
}: {
  options: readonly GlassTabOption<T>[];
  value: T;
  onValueChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
  highlightClassName?: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const { dark } = useLiquidGlass();
  const resolvedHighlight =
    highlightClassName ||
    (dark
      ? 'bg-[#2a3142] border border-white/15 shadow-xs'
      : 'bg-white border border-black/8 shadow-xs');

  return (
    <GlassTabs
      aria-label={ariaLabel}
      value={value}
      onValueChange={onValueChange}
      options={options}
      size={size}
      highlightClassName={resolvedHighlight}
      className={className}
    />
  );
}

export function LiquidGlassSlider({
  value,
  onChange,
  min,
  max,
  step = 1,
  label = '',
}: {
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  label?: string;
}) {
  const { dark } = useLiquidGlass();
  return (
    <RangeSlider
      value={value}
      onChange={onChange}
      min={min}
      max={max}
      step={step}
      label={label}
      showValue={false}
      size="sm"
      theme={dark ? 'dark' : 'light'}
      color={dark ? '#f07c67' : '#b83728'}
    />
  );
}

export function LiquidGlassSwitch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: ReactNode;
  disabled?: boolean;
}) {
  const { dark } = useLiquidGlass();
  return (
    <Switch
      checked={checked}
      onChange={onChange}
      label={label}
      description={typeof description === 'string' ? description : undefined}
      disabled={disabled}
      size="sm"
      labelSide="left"
      theme={dark ? 'dark' : 'light'}
      color={dark ? '#f07c67' : '#b83728'}
    />
  );
}

export function triggerLiquidToastGather(element: HTMLElement | null, reducedMotion: boolean): (() => void) | null {
  if (reducedMotion || !element || !canGather()) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return gatherPage(
    { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
    { keep: element },
  );
}

export {
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
};
