// La carte « à la une » : la partie d'un ami en cours, sinon mes dernières parties.
import { useState } from "react";
import { ROLE_LABEL } from "../../../format";
import type { Catalog } from "../../../generated/Catalog";
import type { MatchSummary } from "../../../generated/MatchSummary";
import type { RiotId } from "../../../generated/RiotId";
import { t } from "../../../i18n";
import { championImage, championName, duration, since } from "../../../profile-format";
import GameIcon from "../../GameIcon";
import Icon from "../../Icon";
import RoleIcon from "../../tierlist/RoleIcon";
import { useFriendsWatch } from "../useFriendsWatch";
import Art from "./Art";
import { centeredOf } from "./dash-data";
import { lastSlide, liveSlide, type Seat, type Slide } from "./live-slot";

/** Dernières parties que les flèches font défiler. */
const LAST = 6;

interface Props {
  matches: MatchSummary[];
  puuid: string;
  region: string | null;
  loading: boolean;
  catalog: Catalog | null;
  onSearch(id: RiotId): void;
  onNavigate(tab: string): void;
}

function Player({ seat, others, catalog }: { seat: Seat; others: Seat[]; catalog: Catalog | null }) {
  const champion = championName(catalog, seat.championId, seat.championName);
  return (
    <li>
      <span className="dspot-cut">
        <Art className="dbox-art" src={centeredOf(catalog, seat.championId, seat.championName)} />
      </span>
      <span className="dspot-who">
        <strong>{seat.name || champion}</strong>
        <small>
          {seat.role && (
            <>
              <RoleIcon role={seat.role} />
              <span className="sr-only">{ROLE_LABEL[seat.role]}, </span>
            </>
          )}
          {champion}
        </small>
        {others.length > 0 && (
          <span className="dspot-team" aria-hidden="true">
            {others.map((o) => (
              <GameIcon key={`${o.puuid}-${o.championId}`} src={championImage(catalog, o.championId, o.championName)} fallback={<span className="dnoimg" />} />
            ))}
          </span>
        )}
      </span>
    </li>
  );
}

export default function DashSpotlight({ matches, puuid, region, loading, catalog, onSearch, onNavigate }: Props) {
  const { playing, now } = useFriendsWatch();
  const [at, setAt] = useState(0);
  const live = playing.flatMap(({ friend, game }) => liveSlide(game, friend.puuid, friend.riotId) ?? []);
  const slides: Slide[] = live.length > 0 ? live : matches.slice(0, LAST).flatMap((m) => lastSlide(m, puuid) ?? []);
  const index = slides.length ? ((at % slides.length) + slides.length) % slides.length : 0;
  const slide = slides[index];
  const watch = () => {
    if (!slide?.friend) return onNavigate("history");
    onSearch(slide.friend);
    onNavigate("live");
  };

  return (
    <section className="dbox dspot" aria-label={t("dash.spot.title")}>
      {/* La zone d'annonce reste en place quand la carte change. */}
      <p className="sr-only" aria-live="polite">
        {live.length > 0 ? t("friends.playingNames", { names: playing.map((p) => p.friend.riotId.gameName).join(", ") }) : ""}
      </p>
      {!slide && loading ? (
        <span className="skel fill" aria-hidden="true" />
      ) : !slide ? (
        <p className="dbox-empty">{t("dash.spot.empty")}</p>
      ) : (
        <>
          <p className={`dspot-badge ${slide.kind}`}>
            {region && <span className="dspot-region">{region}</span>}
            {slide.kind === "live" ? (
              <>
                <Icon name="live" size={12} /> {slide.at > 0 ? duration(Math.max(0, Math.floor((now - slide.at) / 1000))) : t("friends.starting")} · {t("dash.spot.live")}
              </>
            ) : (
              <>
                {t(slide.win ? "home.res.win" : "home.res.loss")} · {since(slide.at, now)}
              </>
            )}
          </p>
          <ul>
            <Player seat={slide.lead} others={slide.allies} catalog={catalog} />
            {slide.ally && <Player seat={slide.ally} others={[]} catalog={catalog} />}
            {slide.foe && <Player seat={slide.foe} others={slide.foes} catalog={catalog} />}
          </ul>
          <span className="dspot-sep first" aria-hidden="true">&amp;</span>
          <span className="dspot-sep second" aria-hidden="true">vs</span>
          {slides.length > 1 && (
            <>
              <button type="button" className="dspot-arrow prev" aria-label={t("dash.spot.prev")} onClick={() => setAt(index - 1)}>
                <Icon name="back" size={18} />
              </button>
              <button type="button" className="dspot-arrow next" aria-label={t("dash.spot.next")} onClick={() => setAt(index + 1)}>
                <Icon name="forward" size={18} />
              </button>
            </>
          )}
          <button
            type="button"
            className="dspot-watch"
            aria-label={slide.friend ? t("friends.watchFor", { name: `${slide.friend.gameName}#${slide.friend.tagLine}` }) : undefined}
            onClick={watch}
          >
            <Icon name="watch" size={14} />
            {t("dash.spot.watch")}
          </button>
        </>
      )}
    </section>
  );
}
