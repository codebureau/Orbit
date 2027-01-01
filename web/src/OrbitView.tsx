import type { Item } from '../../shared/src/api.ts';
import type { Clock } from '../../shared/src/dates.ts';
import { plainName } from '../../shared/src/emoji.ts';
import { type Planet, RINGS, type Ring, SKY, type Thing } from '../../shared/src/orbit.ts';
import { howPressing } from '../../shared/src/pressing.ts';
import { type Routine, routineStanding } from '../../shared/src/routines.ts';
import { standing } from '../../shared/src/supply.ts';
import { TYPE_NAMES, typeOf } from '../../shared/src/types.ts';
import { Glyph } from './Glyph.tsx';

const NAMES: Record<Ring, string> = { 0: 'Today', 1: 'This week', 2: 'Later' };

interface Props {
  planets: Planet[];
  clock: Clock;
  picked?: string;
  /** Who has taken it on, if anyone has. */
  whose: (thing: Item | Routine) => string | undefined;
  onPick: (id: string) => void;
}

const part = (length: number, whole: number) => `${(100 * length) / whole}%`;

/** What needs someone, closer as it becomes urgent. Picking one shows its card, and its moons'. */
export function OrbitView({ planets, clock, picked, whose, onPick }: Props) {
  return (
    <fieldset className="sky">
      <legend className="unseen">What is circling home, the most urgent first</legend>
      <svg viewBox={`0 0 ${SKY.width} ${SKY.height}`} aria-hidden="true">
        {([0, 1, 2] as const).map((ring) => (
          <ellipse
            key={ring}
            className="ring"
            cx={SKY.width / 2}
            cy={SKY.height / 2}
            rx={RINGS[ring].x}
            ry={RINGS[ring].y}
          />
        ))}
        <circle className="planet" cx={SKY.width / 2} cy={SKY.height / 2} r="20" />
        <circle className="moon" cx={SKY.width / 2} cy={SKY.height / 2 - 34} r="6" />
      </svg>
      {([0, 1, 2] as const).map((ring) => (
        <span
          key={ring}
          className="ring-name"
          aria-hidden="true"
          style={{ top: part(SKY.height / 2 - RINGS[ring].y, SKY.height) }}
        >
          {NAMES[ring]}
        </span>
      ))}
      {planets.map((planet) => {
        const { id, name, ring, x, y, moons } = planet;
        const who = whose(planet.item ?? planet.routine);
        return (
          <button
            key={id}
            className={`circling ${look(planet, clock)}`}
            type="button"
            aria-pressed={id === picked}
            aria-label={[planet, ...moons.map((item) => ({ item }))]
              .map((one) =>
                [says(one, clock), whose(one.item ?? one.routine)].filter(Boolean).join(', '),
              )
              .join('. ')}
            style={{
              left: part(x, SKY.width),
              top: part(y, SKY.height),
              ['--dot' as string]: `${RINGS[ring].dot}px`,
            }}
            onClick={() => onPick(id)}
          >
            <i>
              <Glyph of={typeOf(planet.item ?? planet.routine)} />
              {moons.map((item, index) => (
                <b
                  key={item.id}
                  className={look({ item }, clock)}
                  style={{ ['--turn' as string]: `${index / moons.length}turn` }}
                />
              ))}
            </i>
            {/* Too small for an emoji as well, and its symbol is already there. */}
            <span>{plainName(name)}</span>
            {who && <span className="by">{who}</span>}
          </button>
        );
      })}
    </fieldset>
  );
}

/** A moon has no name on screen, so this is where a screen reader hears of it. */
const says = ({ item, routine }: Thing, clock: Clock) =>
  item
    ? `${item.name}: ${standing(item, clock.today)}, ${TYPE_NAMES[typeOf(item)].toLowerCase()}`
    : `${routine.name}: ${routineStanding(routine, clock)}, ${TYPE_NAMES.repeats.toLowerCase()}`;

function look({ item, routine }: Thing, clock: Clock): string {
  if (item?.order) return 'coming';
  return howPressing(item ?? routine, clock) ?? 'resting';
}
