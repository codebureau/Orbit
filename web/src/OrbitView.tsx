import type { Item } from '../../shared/src/api.ts';
import { type Planet, RINGS, type Ring, SKY } from '../../shared/src/orbit.ts';
import { attention, standing } from '../../shared/src/supply.ts';

const NAMES: Record<Ring, string> = { 0: 'Today', 1: 'This week', 2: 'Later' };

interface Props {
  planets: Planet[];
  today: string;
  picked?: string;
  onPick: (item: Item) => void;
}

const part = (length: number, whole: number) => `${(100 * length) / whole}%`;

/** Everything circling home, closer as it becomes urgent. Picking one shows its card below. */
export function OrbitView({ planets, today, picked, onPick }: Props) {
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
      {planets.map(({ item, ring, x, y }) => (
        <button
          key={item.id}
          className={`circling ${look(item, today)}`}
          type="button"
          aria-pressed={item.id === picked}
          aria-label={`${item.name}: ${standing(item, today)}`}
          style={{
            left: part(x, SKY.width),
            top: part(y, SKY.height),
            ['--dot' as string]: `${RINGS[ring].dot}px`,
          }}
          onClick={() => onPick(item)}
        >
          <span>{item.name}</span>
        </button>
      ))}
    </fieldset>
  );
}

function look(item: Item, today: string): string {
  if (item.order) return 'coming';
  return attention(item, today)?.soon ? 'needing' : 'resting';
}
