interface RoutinesProps {
  routines: { id: string; name: string; schedule: string }[];
}

export function Routines({ routines }: RoutinesProps) {
  return (
    <ul>
      {routines.map((routine) => (
        <li key={routine.id}>
          {routine.name} <time>{routine.schedule}</time>
        </li>
      ))}
    </ul>
  );
}
