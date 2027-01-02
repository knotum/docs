type ProductLabelProps = {
  name: string;
  version?: string | null;
};

export function ProductLabel({ name, version }: ProductLabelProps) {
  return (
    <div className="flex flex-wrap items-center gap-3 font-heading text-sm font-bold">
      <span className="flex items-center gap-2 uppercase tracking-[0.14em]">
        <span className="size-2 rounded-full bg-(--coral)" />
        {name}
      </span>
      {version && (
        <span className="rounded-full bg-(--coral)/15 px-2.5 py-0.5 text-fd-primary">
          {`v${version}`}
        </span>
      )}
    </div>
  );
}
