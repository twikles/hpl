import Icon from "../Icon";

/** Sens du tri : la place est toujours réservée ; la feuille le montre au survol et au focus. */
export default function SortMark({ dir }: { dir: "asc" | "desc" }) {
  return (
    <span className="sort-mark" aria-hidden="true">
      <Icon name={dir === "asc" ? "sortAsc" : "sortDesc"} size={12} />
    </span>
  );
}
