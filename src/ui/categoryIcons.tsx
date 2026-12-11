/**
 * Workout category icons (FSE-5). Original line drawings in PIXEL's icon style (DESIGN-SPEC §5): 24 px grid,
 * 1.9 px stroke, round caps/joins, currentColor. Each category also has its own hue + text label
 * (colour is never the only signal).
 */
import type { ReactNode } from 'react';
import { WORKOUT_CATEGORY_LABEL, type WorkoutCategory } from '../domain/workouts';

const PATHS: Record<WorkoutCategory, ReactNode> = {
  // Hoop: backboard, rim and net
  shooting: (
    <>
      <rect x="3" y="2.5" width="18" height="8.5" rx="1.5" />
      <path d="M9 11V7.5h6V11" />
      <path d="M6.5 11h11" />
      <path d="M7.5 11l1.8 9.5h5.4l1.8-9.5" />
      <path d="M9.6 11.5l4.6 8.5M14.4 11.5l-4.6 8.5" />
    </>
  ),
  // Ball handling: ball on the move (speed lines) bouncing off the floor
  handling: (
    <>
      <circle cx="14" cy="10.5" r="6" />
      <path d="M8 10.5h12M14 4.5c-2 1.7-3 3.7-3 6s1 4.3 3 6M14 4.5c2 1.7 3 3.7 3 6s-1 4.3-3 6" />
      <path d="M2.5 7.5h3M2 11h3M2.5 14.5h3" />
      <path d="M9 21h10" />
    </>
  ),
  // Gym lifts: barbell with plates
  gym: (
    <>
      <path d="M7.5 12h9" />
      <rect x="4.5" y="6" width="3" height="12" rx="1" />
      <rect x="16.5" y="6" width="3" height="12" rx="1" />
      <path d="M2.5 9v6M21.5 9v6" />
    </>
  ),
  // Finishing: drive path curving up into the rim (layup)
  finishing: (
    <>
      <path d="M13 6.5h8" />
      <path d="M14 6.5l1.2 5h3.6l1.2-5" />
      <path d="M3 21c1.2-6 4.6-10.6 9.6-12.8" />
      <path d="M8.8 7.6l3.8.6-1.4 3.6" />
    </>
  ),
};

export function CategoryIcon(props: { category: WorkoutCategory; size?: number; className?: string; title?: string }) {
  const size = props.size ?? 24;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"
      className={props.className} role={props.title ? 'img' : undefined} aria-label={props.title} aria-hidden={props.title ? undefined : true}
      data-icon={`cat-${props.category}`}>
      {PATHS[props.category]}
    </svg>
  );
}

/** Tinted icon tile used on workout cards, the Home hero, the schedule and the builder. */
export function CategoryTile(props: { category: WorkoutCategory; size?: 'sm' | 'md' | 'xs'; testId?: string }) {
  const px = props.size === 'xs' ? 18 : props.size === 'sm' ? 20 : 26;
  return (
    <span className={`cat-tile c-${props.category} ${props.size ?? 'md'}`} data-testid={props.testId ?? 'cat-icon'} data-category={props.category} title={WORKOUT_CATEGORY_LABEL[props.category]}>
      <CategoryIcon category={props.category} size={px} />
      <span className="sr-only">{WORKOUT_CATEGORY_LABEL[props.category]}</span>
    </span>
  );
}

export function CategoryChip(props: { category: WorkoutCategory }) {
  return <span className={`chip cat-chip c-${props.category}`} data-testid="cat-chip"><CategoryIcon category={props.category} size={14} /> {WORKOUT_CATEGORY_LABEL[props.category]}</span>;
}
