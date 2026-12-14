import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { DEMO_RELEASE_IDS } from '@/data/mock';
import type { Release } from '@/types';
import { ApiError, apiGet } from '@/utils/api';
import { isReleaseId, normalizeBarcode } from '@/utils/validation';
import { vigente } from '@/utils/vigencia';

// 'cargando': todavía no respondió el backend. 'listo': hay datos de Discogs de esta sesión.
// 'sin-conexion': el backend no respondió; se muestra lo último guardado, si hay.
export type CatalogStatus = 'cargando' | 'listo' | 'sin-conexion';

// Resultado de buscar un código en Discogs. sinConexion: el backend no respondió y las ediciones
// salen de las que ya están guardadas en el teléfono. porLimite: además, el motivo fue un límite de pedidos (429 o 503).
export type BarcodeSearch = { releases: Release[]; sinConexion: boolean; porLimite: boolean };

type ReleasesContextValue = {
  releases: Release[];
  status: CatalogStatus;
  getRelease: (id: string) => Release | undefined;
  // Todas las ediciones con ese código (puede haber varias, como Back In Black).
  releasesByBarcode: (barcode: string) => Release[];
  // Busca el código en Discogs (a través del backend) y suma al catálogo las ediciones que encuentre.
  searchBarcode: (barcode: string) => Promise<BarcodeSearch>;
  // Pide al backend los discos que todavía no están en el catálogo (de la colección de otro usuario,
  // de una reseña o de un disco abierto desde otro lado). Resuelve cuando terminaron de llegar.
  ensureReleases: (ids: string[]) => Promise<void>;
};

// Última copia de los discos (los de la demo y los escaneados), para abrir la app sin conexión
// o con el backend apagado.
const STORAGE_KEY = 'sleeve-catalog';

const DEMO_IDS = DEMO_RELEASE_IDS.map(String);

const ReleasesContext = createContext<ReleasesContextValue | undefined>(undefined);

function conCodigo(releases: Iterable<Release>, barcode: string) {
  const codigo = normalizeBarcode(barcode);
  return [...releases].filter((r) => r.barcode !== null && normalizeBarcode(r.barcode) === codigo);
}

// Máximo de ediciones por pedido que acepta el backend (MAX_IDS en src/index.ts de sleeve-backend).
const MAX_IDS = 50;

// Pide varias ediciones en un solo pedido al backend (GET /api/ediciones?ids=…), en tandas de 50.
// Antes era un pedido por edición: abrir la app eran 10 idas y vueltas aunque todo estuviera en la base del backend.
// El backend omite las que no pudo traer, así que las fallidas son las pedidas que no volvieron.
async function pedirEdiciones(ids: string[]) {
  const tandas: string[][] = [];
  for (let i = 0; i < ids.length; i += MAX_IDS) tandas.push(ids.slice(i, i + MAX_IDS));
  // allSettled: si falla una tanda, las demás llegan igual.
  const resultados = await Promise.allSettled(
    tandas.map((tanda) => apiGet<Release[]>(`/api/ediciones?ids=${tanda.join(',')}`)),
  );
  const traidas: Release[] = [];
  const fallidas: { id: string; motivo: unknown }[] = [];
  resultados.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      traidas.push(...r.value);
      const llegaron = new Set(r.value.map((e) => e.id));
      tandas[i].filter((id) => !llegaron.has(id)).forEach((id) => fallidas.push({ id, motivo: 'el backend no la devolvió' }));
    } else {
      tandas[i].forEach((id) => fallidas.push({ id, motivo: r.reason }));
    }
  });
  return { traidas, fallidas };
}

// Aviso en la consola de Metro: sin esto, un disco que no carga desaparece sin explicación.
function avisarFallidas(fallidas: { id: string; motivo: unknown }[]) {
  fallidas.forEach((f) => console.warn(`No se pudo cargar el disco ${f.id}: ${String(f.motivo)}`));
}

// Une el catálogo: primero la demo, en su orden, y después los escaneados. Lo más nuevo pisa lo guardado.
function unir(...listas: Release[][]) {
  const porId = new Map(listas.flat().map((r) => [r.id, r]));
  const demo = DEMO_IDS.map((id) => porId.get(id)).filter((r): r is Release => r !== undefined);
  const escaneados = [...porId.values()].filter((r) => !DEMO_IDS.includes(r.id));
  return [...demo, ...escaneados];
}

// Única puerta de la app a los discos. Los datos vienen de Discogs a través del backend:
// las pantallas no saben de dónde salen.
export function ReleasesProvider({ children }: { children: ReactNode }) {
  const [releases, setReleases] = useState<Release[]>([]);
  const [status, setStatus] = useState<CatalogStatus>('cargando');
  // Copia del catálogo para searchBarcode: así la función no cambia con cada disco nuevo
  // y la pantalla de Buscar no repite la búsqueda.
  const conocidos = useRef<Release[]>([]);
  // Ids que ya se están pidiendo, para no pedir dos veces el mismo disco.
  const pedidos = useRef(new Set<string>());

  useEffect(() => {
    conocidos.current = releases;
    // Se guarda cada vez que cambia el catálogo (carga inicial o disco escaneado).
    if (releases.length > 0) {
      AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(releases)).catch(() => {
        // Guardado best-effort.
      });
    }
  }, [releases]);

  useEffect(() => {
    let cancelado = false;
    async function cargar() {
      // 1. Lo último guardado, para mostrar algo al instante aunque el backend tarde o no esté.
      let guardados: Release[] = [];
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        // Solo las que se consultaron a Discogs hace menos de 6 horas (términos de uso de Discogs).
        // Las demás se vuelven a pedir al backend cuando hacen falta.
        if (raw) guardados = (JSON.parse(raw) as Release[]).filter((r) => vigente(r));
      } catch {
        // Lectura best-effort.
      }
      if (!cancelado && guardados.length > 0) setReleases((actuales) => unir(guardados, actuales));

      // 2. Los discos de la demo, en paralelo. Los escaneados no se vuelven a pedir: queda su copia guardada.
      let { traidas, fallidas } = await pedirEdiciones(DEMO_IDS);
      // Un reintento para los que fallaron: en una prueba, la primera carga perdió un disco sin motivo visible
      // y al recargar apareció. Si hay backend, el segundo intento casi siempre alcanza.
      if (!cancelado && fallidas.length > 0 && fallidas.length < DEMO_IDS.length) {
        const reintento = await pedirEdiciones(fallidas.map((f) => f.id));
        traidas = [...traidas, ...reintento.traidas];
        fallidas = reintento.fallidas;
      }
      if (cancelado) return;
      avisarFallidas(fallidas);
      if (traidas.length === 0) {
        setStatus('sin-conexion');
        return;
      }
      // Si alguno falló, queda su copia guardada.
      setReleases((actuales) => unir(guardados, actuales, traidas));
      setStatus('listo');
    }
    cargar();
    return () => {
      cancelado = true;
    };
  }, []);

  const searchBarcode = useCallback(async (barcode: string): Promise<BarcodeSearch> => {
    const codigo = normalizeBarcode(barcode);
    let encontradas: Release[];
    try {
      // Un solo pedido: el backend busca el código (o usa la búsqueda guardada) y devuelve las ediciones
      // completas, con tapa, país y sello. Antes eran dos: la búsqueda y después el detalle de cada edición nueva.
      encontradas = await apiGet<Release[]>(`/api/ediciones?codigo=${codigo}`);
    } catch (e) {
      // Sin backend o sin Discogs: se busca entre los discos guardados en el teléfono.
      // 429 es el límite por IP del backend y 503 el de pedidos a Discogs: hay conexión, pero hay que esperar.
      const porLimite = e instanceof ApiError && (e.status === 429 || e.status === 503);
      return { releases: conCodigo(conocidos.current.filter((r) => vigente(r)), codigo), sinConexion: true, porLimite };
    }
    if (encontradas.length > 0) setReleases((actuales) => unir(actuales, encontradas));
    return { releases: encontradas, sinConexion: false, porLimite: false };
  }, []);

  const ensureReleases = useCallback(async (ids: string[]) => {
    const conocidosIds = new Set(conocidos.current.map((r) => r.id));
    // Un id inválido no se pide: el backend lo rechazaría y, sin codificar, podría cambiar el pedido.
    const faltan = [...new Set(ids)].filter((id) => isReleaseId(id) && !conocidosIds.has(id) && !pedidos.current.has(id));
    if (faltan.length === 0) return;
    faltan.forEach((id) => pedidos.current.add(id));
    const { traidas, fallidas } = await pedirEdiciones(faltan);
    faltan.forEach((id) => pedidos.current.delete(id));
    avisarFallidas(fallidas);
    if (traidas.length > 0) setReleases((actuales) => unir(actuales, traidas));
  }, []);

  const value = useMemo<ReleasesContextValue>(() => {
    const porId = new Map(releases.map((r) => [r.id, r]));
    return {
      releases,
      status,
      getRelease: (id) => porId.get(id),
      releasesByBarcode: (barcode) => conCodigo(releases, barcode),
      searchBarcode,
      ensureReleases,
    };
  }, [releases, status, searchBarcode, ensureReleases]);

  return <ReleasesContext.Provider value={value}>{children}</ReleasesContext.Provider>;
}

export function useReleases(): ReleasesContextValue {
  const context = useContext(ReleasesContext);
  if (!context) throw new Error('useReleases debe usarse dentro de <ReleasesProvider>');
  return context;
}
