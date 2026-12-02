import { Binoculars, LocateFixed, MapPin, MousePointer2, Plane } from "lucide-react";
import type { GameModeId } from "../../../core/gameModes";
import "../../../styles/game-covers.css";

function FlagPrint({ code }: { code: string }) {
  return <img className="cover-flag" src={`/assets/flags/${code}.svg`} alt="" />;
}

function AtlasPrint({ id }: { id: string }) {
  return <img className="cover-map" src={`/assets/field-maps/${id}.svg`} alt="" />;
}

function Outline({ code }: { code: string }) {
  return <img className="cover-outline" src={`/assets/country-shapes/${code}.svg`} alt="" />;
}

// Library of Congress Photochrom prints, ca. 1890–1900.
// Piccadilly Circus: https://www.loc.gov/item/2002696938/
// Blue Bridge and the Amstel: https://www.loc.gov/item/2001698756/
function Postcard({ place }: { place: "London" | "Amsterdam" }) {
  return <span className="cover-postcard"><img src={`/assets/landing/prints/${place === "London" ? "piccadilly" : "amstel"}.webp`} alt="" /><i>{place}</i></span>;
}

export function GameCover({ mode }: { mode: GameModeId }) {
  switch (mode) {
    case "flags": return <><FlagPrint code="fi" /><FlagPrint code="jp" /></>;
    case "flag-colors": return <span className="cover-fan"><i /><i /><i /><i /></span>;
    case "shapes": return <Outline code="it" />;
    case "codes": return <span className="cover-tag"><b>NZ</b><i /></span>;
    case "capitals": return <Postcard place="London" />;
    case "capital-recall": return <><Outline code="pe" /><em className="cover-place">Peru</em></>;
    case "name-all": return <img className="cover-globe" src="/assets/landing/atlas-globe.svg" alt="" />;
    case "click-country": return <><AtlasPrint id="central-europe" /><MousePointer2 className="cover-pointer" /></>;
    case "spot-country": return <><Outline code="jp" /><LocateFixed className="cover-sight" /></>;
    case "puzzle": return <><Outline code="es" /><Outline code="fr" /><Outline code="it" /></>;
    case "map-tap": return <><AtlasPrint id="northeast-asia" /><MapPin className="cover-pin" /></>;
    case "worldsplit": return <><img className="cover-globe" src="/assets/landing/atlas-globe.svg" alt="" /><i className="cover-split" /></>;
    case "flyover": return <><AtlasPrint id="alps" /><Plane className="cover-plane" /></>;
    case "overland": return <><AtlasPrint id="rhine-danube" /><span className="cover-journey"><FlagPrint code="ch" /><span>→</span><FlagPrint code="nl" /></span></>;
    case "mystery": return <><Outline code="gr" /><b className="cover-unknown">?</b></>;
    case "geoguessr": return <><Postcard place="Amsterdam" /><MapPin className="cover-photo-pin" /></>;
    case "streetview-country": return <><Postcard place="London" /><Binoculars className="cover-photo-pin" /></>;
  }
}
