import { zipSync, strToU8 } from "../../plugins/x-live-transit/vendor/fflate/browser.js";
import { parseGtfs } from "../../plugins/x-live-transit/gtfs.js";

export function fixture() {
  const tables = {
    agency: "agency_id,agency_name\na,One\nb,Two",
    routes: "route_id,route_short_name,agency_id\nr,Bus,a\ns,Bus,b\nt,Bus,",
    trips: "route_id,trip_id,trip_headsign\nr,A,East\nr,B,East\nr,C,East\nr,D,East\nr,E,East\ns,F,East\nt,G,",
    stops: "stop_id,stop_name,stop_lat,stop_lon,parent_station,location_type,platform_code\n" +
      "x,Ａ  B,0,0,p,0,03\ny,South,0,0,p,,\np,Station,0,0,,1,\ne,Door,0,0,p,2,\nz,End,,,p,,",
    stop_times: "trip_id,stop_id,stop_sequence,pickup_type,stop_headsign\n" +
      ["A","B","C","D","F"].map(id =>
        id + ",x,30,1,\n" + id + ",x,10," + (id === "C" ? "3" : "2") + "," +
        (id === "D" ? "West" : "Loop") + "\n" + id + ",y,20,1,").join("\n") +
      "\nE,x,10,,\nE,z,20,,\nG,y,1,,",
  };
  return structuredClone(parseGtfs(zipSync(Object.fromEntries(Object.entries(tables)
    .map(([key, text]) => [key + ".txt", strToU8(text)])))));
}
