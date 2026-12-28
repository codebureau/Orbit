import type { Clock } from '../../shared/src/dates.ts';
import { type Planet, RINGS, type Ring, SKY } from '../../shared/src/orbit.ts';
import { dueNow, routineStanding } from '../../shared/src/routines.ts';
import { attention, standing } from '../../shared/src/supply.ts';

const NAMES: Record<Ring, string> = { 0: 'Today', 1: 'This week', 2: 'Later' };

interface Props {
  planets: Planet[];
  clock: Clock;
  picked?: string;
  onPick: (id: string) => void;
}

const part = (length: number, whole: number) => `${(100 * length) / whole}%`;

/** Everything circling home, closer as it becomes urgent. Picking one shows its card below. */
export function OrbitView({ planets, clock, picked, onPick }: Props) {
  return (
    <fieldset className="sky">
      <legend className="unseen">Everything circling home, the most urgent first</legend>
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
        const { id, name, ring, x, y } = planet;
        return (
          <button
            key={id}
            className={`circling ${look(planet, clock)}`}
            type="button"
            aria-pressed={id === picked}
            aria-label={`${name}: ${stands(planet, clock)}`}
            style={{
              left: part(x, SKY.width),
              top: part(y, SKY.height),
              ['--dot' as string]: `${RINGS[ring].dot}px`,
            }}
            onClick={() => onPick(id)}
          >
            <span>{name}</span>
          </button>
        );
      })}
    </fieldset>
  );
}

const stands = ({ item, routine }: Planet, clock: Clock) =>
  item ? standing(item, clock.today) : routineStanding(routine, clock);

function look({ item, routine }: Planet, clock: Clock): string {
  if (routine) return dueNow(routine, clock) ? 'needing' : 'resting';
  if (item.order) return 'coming';
  return attention(item, clock.today)?.soon ? 'needing' : 'resting';
}
