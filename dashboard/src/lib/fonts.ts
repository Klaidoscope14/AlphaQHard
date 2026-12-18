// One pair of typefaces for the public site and the dashboard.
import { Archivo, IBM_Plex_Mono } from "next/font/google";

export const archivo = Archivo({ variable: "--font-archivo", subsets: ["latin"], axes: ["wdth"] });
export const plex = IBM_Plex_Mono({ variable: "--font-plex", subsets: ["latin"], weight: ["400", "500"] });
