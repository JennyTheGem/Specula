import Spinner from "./beyond/primitives/spinner";

/** What runs with the backups. Stays on the page while empty, so a screen reader hears the line appear. */
export default function BackingUp({ id, children }: { id?: string; children: string | null }) {
  return (
    <p id={id} role="status" className="backingUp">
      {children && (
        <>
          <Spinner size="sm" label="" delay={0} />
          {children}
        </>
      )}
    </p>
  );
}
