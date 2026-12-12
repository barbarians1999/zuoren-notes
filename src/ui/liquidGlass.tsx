import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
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
import { ReducedMotionContext, usePanelMotion } from '../uiMotion';
import { useOverlayFocus } from './overlays';

export type LiquidGlassState = {
  active: boolean;
  dark: boolean;
  reducedMotion: boolean;
  reducedTransparency: boolean;
};

export const LiquidGlassContext = createContext<LiquidGlassState>({
  active: false,
  dark: false,
  reducedMotion: false,
  reducedTransparency: false,
});

export function useLiquidGlass(): LiquidGlassState {
  return useContext(LiquidGlassContext);
}

export function syncLiquidGlassTempo(reducedMotion: boolean) {
  setGlassTempo(reducedMotion ? 'quick' : 'default');
}

export function useFloatingGlassOptics(variant: 'bar' | 'dock' | 'popover' | 'menu' = 'bar'): GlassOptics {
  const { dark } = useLiquidGlass();
  return useMemo<GlassOptics>(() => {
    if (variant === 'menu') {
      return {
        bendMode: 'radial',
        bendDepth: 0.48,
        bendCurve: 10,
        saturation: 1.48,
        refraction: 0.85,
        dispersion: 0.03,
        magnify: 0,
        frostMix: 0.88,
        frostEdge: 1.15,
        light: 0.36,
        cursorLight: false,
        shadow: 0,
        borderColor: dark ? '#ffffff' : '#000000',
        borderAlpha: dark ? 0.20 : 0.08,
        borderWidth: 0.4,
        outlineColor: '#000000',
        outlineAlpha: dark ? 0.28 : 0.06,
        outlineWidth: 0.6,
        tintColor: dark ? '#171c28' : '#ffffff',
        dark: {
          tintColor: '#171c28',
          tint: 0.70,
          borderColor: '#ffffff',
          borderAlpha: 0.20,
          outlineColor: '#000000',
          outlineAlpha: 0.28,
        },
      };
    }
    if (variant === 'popover') {
      return {
        bendMode: 'radial',
        bendDepth: 0.58,
        bendCurve: 12,
        saturation: 1.48,
        refraction: 0.92,
        dispersion: 0.03,
        magnify: 0,
        frostMix: 0.88,
        frostEdge: 1.15,
        light: 0.38,
        cursorLight: false,
        shadow: 0,
        borderColor: dark ? '#ffffff' : '#000000',
        borderAlpha: dark ? 0.20 : 0.08,
        borderWidth: 0.4,
        outlineColor: '#000000',
        outlineAlpha: dark ? 0.28 : 0.06,
        outlineWidth: 0.6,
        tintColor: dark ? '#171c28' : '#ffffff',
        dark: {
          tintColor: '#171c28',
          tint: 0.72,
          borderColor: '#ffffff',
          borderAlpha: 0.20,
          outlineColor: '#000000',
          outlineAlpha: 0.28,
        },
      };
    }
    if (variant === 'dock') {
      return {
        saturation: 1.45,
        refraction: 1.12,
        dispersion: 0.16,
        frostMix: 0.90,
        frostEdge: 1.10,
        mirror: 0.88,
        light: 0.96,
        cursorLight: true,
        shadow: 0.9,
        borderColor: '#ffffff',
        borderAlpha: dark ? 0.22 : 0.62,
        borderWidth: 1,
        outlineColor: '#000000',
        outlineAlpha: dark ? 0.30 : 0.08,
        outlineWidth: 0.8,
        tintColor: dark ? '#141924' : '#f8fafc',
        dark: {
          tintColor: '#141924',
          tint: 0.80,
          borderColor: '#ffffff',
          borderAlpha: 0.22,
          outlineColor: '#000000',
          outlineAlpha: 0.30,
        },
      };
    }
    return {
      saturation: 1.38,
      refraction: 1.0,
      dispersion: 0.12,
      frostMix: 0.90,
      frostEdge: 1.10,
      mirror: 0.84,
      light: 0.92,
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
        tint: 0.78,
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
  variant?: 'bar' | 'dock' | 'popover' | 'menu';
  material?: 'clear' | 'tinted';
  blur?: number;
  tint?: number;
  swell?: boolean;
  pull?: boolean;
  live?: boolean;
  optics?: GlassOptics;
}) {
  const { active, dark, reducedMotion, reducedTransparency } = useLiquidGlass();
  const baseOptics = useFloatingGlassOptics(variant);
  const mergedOptics = useMemo(
    () => (optics ? { ...baseOptics, ...optics } : baseOptics),
    [baseOptics, optics],
  );

  if (!active || reducedTransparency) return null;

  const resolvedBlur = blur ?? (variant === 'menu' || variant === 'popover' ? 12 : 14);
  const resolvedTint = tint ?? (
    variant === 'menu' ? (dark ? 0.74 : 0.72)
      : variant === 'popover' ? (dark ? 0.78 : 0.76)
        : variant === 'dock' ? (dark ? 0.80 : 0.78)
          : dark ? 0.78 : 0.76
  );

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

export type LiquidGlassFontSelectOption<T extends string = string> = {
  value: T;
  label: string;
};

export function LiquidGlassFontSelect<T extends string>({
  value,
  onChange,
  options,
  disabled = false,
  reducedMotion,
  ariaLabel = 'Markdown 正文字体',
  className = '',
}: {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<LiquidGlassFontSelectOption<T>>;
  disabled?: boolean;
  reducedMotion?: boolean;
  ariaLabel?: string;
  className?: string;
}) {
  const { active: liquidGlass, dark, reducedMotion: glassReduced } = useLiquidGlass();
  const contextReduced = useContext(ReducedMotionContext);
  const isReduced = reducedMotion ?? (glassReduced || contextReduced);
  const [menuOpen, setMenuOpen] = useState(false);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    minWidth: number;
    maxHeight: number;
    origin: 'top-left' | 'bottom-left';
  }>({ left: 16, top: 120, minWidth: 176, maxHeight: 240, origin: 'top-left' });

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const selectRef = useRef<HTMLSelectElement | null>(null);
  const menuMotion = usePanelMotion(
    menuOpen,
    isReduced,
    position.origin === 'bottom-left' ? 'up' : 'down',
    () => selectRef.current || wrapperRef.current,
    'scale',
    {
      enter: '--motion-overlay',
      exit: '--motion-exit',
      variant: liquidGlass ? 'liquid-morph' : 'default',
      origin: position.origin,
    },
  );
  const menuRef = menuMotion.ref as RefObject<HTMLDivElement | null>;

  const closeMenu = () => {
    setMenuOpen(false);
  };

  useOverlayFocus(menuOpen && menuMotion.present, menuRef, {
    kind: 'popover',
    onDismiss: closeMenu,
    returnFocus: () => selectRef.current || wrapperRef.current,
  });

  useLayoutEffect(() => {
    if (!menuOpen || !menuMotion.present) return;
    const updatePosition = () => {
      const rect = wrapperRef.current?.getBoundingClientRect();
      if (!rect) return;
      const minWidth = Math.max(176, Math.round(rect.width));
      const estimatedHeight = Math.min(260, options.length * 36 + 14);
      const spaceBelow = window.innerHeight - rect.bottom - 14;
      const spaceAbove = rect.top - 14;
      const openUp = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
      const maxHeight = Math.max(120, Math.min(280, openUp ? spaceAbove : spaceBelow));
      const top = openUp
        ? Math.max(10, rect.top - Math.min(estimatedHeight, spaceAbove) - 6)
        : Math.min(rect.bottom + 6, Math.max(10, window.innerHeight - maxHeight - 10));
      const left = Math.max(8, Math.min(rect.right - minWidth, window.innerWidth - minWidth - 8));
      setPosition({
        left,
        top,
        minWidth,
        maxHeight,
        origin: openUp ? 'bottom-left' : 'top-left',
      });
    };
    updatePosition();
    const close = () => setMenuOpen(false);
    const wheel = (event: WheelEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('resize', updatePosition);
    window.addEventListener('blur', close);
    window.addEventListener('wheel', wheel, { capture: true, passive: true });
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('blur', close);
      window.removeEventListener('wheel', wheel, true);
    };
  }, [menuOpen, menuMotion.present, menuRef, options.length]);

  const selectedOption = options.find(option => option.value === value) ?? options[0];
  const portalTarget = typeof document !== 'undefined' ? (document.querySelector('.app') || document.body) : null;

  return (
    <div
      ref={wrapperRef}
      className={'lg-font-select' + (menuOpen ? ' open' : '') + (className ? ` ${className}` : '')}
    >
      <span className="lg-font-select-trigger" aria-hidden="true">
        <span className="lg-font-select-label">{selectedOption?.label ?? value}</span>
        <ChevronDown size={14} strokeWidth={1.8} className="lg-font-select-chevron" />
      </span>
      <select
        ref={selectRef}
        className="lg-font-select-proxy"
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        disabled={disabled}
        value={value}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          opacity: 0,
          zIndex: 2,
          cursor: disabled ? 'not-allowed' : 'pointer',
          color: 'var(--text)',
          margin: 0,
        }}
        onMouseDown={event => {
          if (disabled) return;
          event.preventDefault();
          selectRef.current?.focus({ preventScroll: true });
        }}
        onClick={event => {
          if (disabled) return;
          event.preventDefault();
          setMenuOpen(prev => !prev);
        }}
        onKeyDown={event => {
          if (disabled) return;
          if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setMenuOpen(true);
          }
        }}
        onChange={event => {
          onChange(event.target.value as T);
        }}
      >
        {options.map(option => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {menuMotion.present && portalTarget && createPortal(
        <div
          ref={menuRef}
          data-glass-host={liquidGlass ? '' : undefined}
          className="lg-font-menu"
          role="menu"
          aria-label={ariaLabel}
          aria-hidden={!menuOpen}
          tabIndex={-1}
          style={{
            left: position.left,
            top: position.top,
            minWidth: position.minWidth,
            maxHeight: position.maxHeight,
            zIndex: 48,
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
            if (event.key === 'Tab') {
              event.preventDefault();
              selectRef.current?.focus({ preventScroll: true });
              setMenuOpen(false);
              return;
            }
            const menuItems = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]:not(:disabled)')];
            if (!menuItems.length) return;
            const index = menuItems.indexOf(document.activeElement as HTMLButtonElement);
            const next =
              event.key === 'ArrowDown' ? (index + 1) % menuItems.length
                : event.key === 'ArrowUp' ? (index - 1 + menuItems.length) % menuItems.length
                  : event.key === 'Home' ? 0
                    : event.key === 'End' ? menuItems.length - 1
                      : -1;
            if (next >= 0) {
              event.preventDefault();
              event.stopPropagation();
              menuItems[next]?.focus({ preventScroll: true });
            }
          }}
        >
          <LiquidGlassSurface variant="menu" tint={dark ? 0.70 : 0.68} />
          <div className="lg-font-menu-list">
            {options.map((option, index) => {
              const selected = option.value === value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  data-dialog-default={selected ? '' : undefined}
                  className={'lg-font-menu-item' + (selected ? ' active' : '')}
                  style={{ '--lg-item-i': index } as CSSProperties}
                  onClick={() => {
                    if (option.value !== value) onChange(option.value);
                    selectRef.current?.focus({ preventScroll: true });
                    setMenuOpen(false);
                  }}
                >
                  <span className="lg-font-menu-item-label">{option.label}</span>
                  <span className="lg-font-menu-item-check" aria-hidden="true">
                    {selected ? <Check size={14} strokeWidth={2.2} /> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </div>,
        portalTarget,
      )}
    </div>
  );
}

export type LiquidGlassAccordionItemData = {
  id: string;
  title: string;
  className?: string;
  content: ReactNode;
  defaultOpen?: boolean;
};

type AccordionSpring = { x: number; v: number; to: number };
type AccordionTileState = {
  open: boolean;
  height: AccordionSpring;
  settled: boolean;
  marginTop: AccordionSpring;
  marginBottom: AccordionSpring;
  top: AccordionSpring;
  bottom: AccordionSpring;
};

const ACCORDION_STIFFNESS = 300;
const ACCORDION_DAMPING = 20;
const ACCORDION_GAP = 8;
const ACCORDION_CORNER = 16;

function makeAccordionSpring(x: number): AccordionSpring {
  return { x, v: 0, to: x };
}

function stepAccordionSpring(s: AccordionSpring, dt: number): boolean {
  if (s.x === s.to && s.v === 0) return false;
  const slices = Math.max(1, Math.ceil(dt / 0.00025));
  const h = dt / slices;
  for (let i = 0; i < slices; i++) {
    s.v += (-ACCORDION_STIFFNESS * (s.x - s.to) - ACCORDION_DAMPING * s.v) * h;
    s.x += s.v * h;
  }
  if (Math.abs(s.x - s.to) < 0.05 && Math.abs(s.v) < 0.5) {
    s.x = s.to;
    s.v = 0;
    return false;
  }
  return true;
}

export function LiquidGlassSettingsAccordion({
  items,
  reducedMotion,
  className = '',
}: {
  items: ReadonlyArray<LiquidGlassAccordionItemData>;
  reducedMotion?: boolean;
  className?: string;
}) {
  const { reducedMotion: glassReduced } = useLiquidGlass();
  const contextReduced = useContext(ReducedMotionContext);
  const isReduced = reducedMotion ?? (glassReduced || contextReduced);
  const baseId = useId();
  const [openIds, setOpenIds] = useState<string[]>(() =>
    items.filter(item => item.defaultOpen).map(item => item.id),
  );

  const itemRefs = useRef(new Map<string, HTMLDivElement>());
  const panelRefs = useRef(new Map<string, HTMLDivElement>());
  const tilesRef = useRef(new WeakMap<HTMLElement, AccordionTileState>());
  const initializedRef = useRef(false);
  const rafRef = useRef(0);
  const openSet = useMemo(() => new Set(openIds), [openIds]);

  const toggleItem = (id: string) => {
    setOpenIds(current => (current.includes(id) ? current.filter(item => item !== id) : [...current, id]));
  };

  useLayoutEffect(() => {
    const px = (n: number) => `${n.toFixed(2)}px`;

    const writeTile = (host: HTMLElement, tile: AccordionTileState, panel: HTMLElement | undefined) => {
      const style = host.style;
      const top = px(Math.max(0, tile.top.x));
      const bottom = px(Math.max(0, tile.bottom.x));
      style.marginTop = px(tile.marginTop.x);
      style.marginBottom = px(tile.marginBottom.x);
      style.borderTopLeftRadius = style.borderTopRightRadius = top;
      style.borderBottomLeftRadius = style.borderBottomRightRadius = bottom;
      if (!panel) return;
      if (!tile.open && tile.settled) {
        panel.hidden = true;
        panel.inert = true;
        panel.style.height = '0px';
        panel.style.marginBottom = '';
        return;
      }
      panel.hidden = false;
      panel.inert = !tile.open;
      panel.style.height = tile.settled ? '' : px(Math.max(0, tile.height.x));
      panel.style.marginBottom = tile.settled || tile.height.x >= 0 ? '' : px(tile.height.x);
    };

    const stopLoop = () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };

    let lastTime = 0;
    const stepFrame = (now: number) => {
      rafRef.current = 0;
      const dt = lastTime ? Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000)) : 1 / 60;
      lastTime = now;
      let moving = false;
      for (const item of items) {
        const host = itemRefs.current.get(item.id);
        if (!host) continue;
        const tile = tilesRef.current.get(host);
        if (!tile) continue;
        const heightMoving = stepAccordionSpring(tile.height, dt);
        const edgesMoving = [
          tile.marginTop,
          tile.marginBottom,
          tile.top,
          tile.bottom,
        ].map(s => stepAccordionSpring(s, dt)).some(Boolean);
        if (!heightMoving && !tile.settled) {
          tile.settled = true;
        }
        writeTile(host, tile, panelRefs.current.get(item.id));
        moving ||= heightMoving || edgesMoving;
      }
      if (moving) {
        rafRef.current = requestAnimationFrame(stepFrame);
      } else {
        lastTime = 0;
      }
    };

    const still = !initializedRef.current || isReduced;
    initializedRef.current = true;
    stopLoop();
    let anyMoving = false;
    items.forEach((item, index) => {
      const host = itemRefs.current.get(item.id);
      if (!host) return;
      const panel = panelRefs.current.get(item.id);
      const isOpen = openSet.has(item.id);
      const above = index > 0 && openSet.has(items[index - 1].id);
      const below = index < items.length - 1 && openSet.has(items[index + 1].id);
      const rest = {
        marginTop: isOpen ? ACCORDION_GAP : index === 0 || above ? 0 : -1,
        marginBottom: isOpen ? ACCORDION_GAP : 0,
        top: isOpen || index === 0 || above ? ACCORDION_CORNER : 0,
        bottom: isOpen || index === items.length - 1 || below ? ACCORDION_CORNER : 0,
      };
      let tile = tilesRef.current.get(host);
      if (!tile) {
        tile = {
          open: isOpen,
          height: makeAccordionSpring(0),
          settled: true,
          marginTop: makeAccordionSpring(rest.marginTop),
          marginBottom: makeAccordionSpring(rest.marginBottom),
          top: makeAccordionSpring(rest.top),
          bottom: makeAccordionSpring(rest.bottom),
        };
        tilesRef.current.set(host, tile);
        writeTile(host, tile, panel);
        return;
      }
      tile.marginTop.to = rest.marginTop;
      tile.marginBottom.to = rest.marginBottom;
      tile.top.to = rest.top;
      tile.bottom.to = rest.bottom;
      if (isOpen) {
        if (panel) {
          panel.hidden = false;
          panel.inert = false;
          if (!tile.open) {
            tile.open = true;
            if (tile.settled) {
              tile.height.x = Math.max(0, panel.offsetHeight);
              tile.height.v = 0;
              tile.settled = false;
            }
          }
          if (!tile.settled) {
            const contentEl = panel.firstElementChild as HTMLElement | null;
            tile.height.to = contentEl?.offsetHeight ?? panel.scrollHeight ?? 0;
          }
        }
      } else {
        if (tile.open) {
          tile.open = false;
          if (tile.settled) {
            tile.height.x = panel?.offsetHeight ?? 0;
            tile.height.v = 0;
            tile.settled = false;
          }
        }
        tile.height.to = 0;
      }
      const springs = [tile.height, tile.marginTop, tile.marginBottom, tile.top, tile.bottom];
      if (still) {
        for (const s of springs) {
          s.x = s.to;
          s.v = 0;
        }
        tile.settled = true;
      }
      const itemMoving = springs.some(s => s.x !== s.to || s.v !== 0);
      writeTile(host, tile, panel);
      anyMoving ||= itemMoving;
    });

    if (anyMoving && !still) {
      lastTime = 0;
      rafRef.current = requestAnimationFrame(stepFrame);
    }

    return () => {
      stopLoop();
    };
  }, [items, openSet, isReduced]);

  return (
    <div className={'lg-accordion' + (className ? ` ${className}` : '')}>
      {items.map(item => {
        const isOpen = openSet.has(item.id);
        const triggerId = `${baseId}-${item.id}-trigger`;
        const panelId = `${baseId}-${item.id}-panel`;
        return (
          <div
            key={item.id}
            ref={el => {
              if (el) itemRefs.current.set(item.id, el);
              else itemRefs.current.delete(item.id);
            }}
            className={'lg-accordion-item' + (item.className ? ` ${item.className}` : '')}
            data-open={isOpen ? '' : undefined}
            data-closed={!isOpen ? '' : undefined}
          >
            <div className="lg-accordion-heading">
              <button
                id={triggerId}
                type="button"
                className="lg-accordion-trigger"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => toggleItem(item.id)}
              >
                <span className="lg-accordion-title">{item.title}</span>
                <ChevronDown size={15} strokeWidth={1.8} className="lg-accordion-chevron" aria-hidden="true" />
              </button>
            </div>
            <div
              id={panelId}
              ref={el => {
                if (el) panelRefs.current.set(item.id, el);
                else panelRefs.current.delete(item.id);
              }}
              role="region"
              aria-labelledby={triggerId}
              className="lg-accordion-panel"
              data-open={isOpen ? '' : undefined}
              data-closed={!isOpen ? '' : undefined}
              style={{ overflow: 'hidden' }}
            >
              <div className="lg-accordion-content">
                {item.content}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export {
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
};
