import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useState, useMemo } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Chip } from '@/components/chip';
import { PrimaryButton } from '@/components/primary-button';
import { ReleaseRow } from '@/components/release-row';
import { fontSize, radius, spacing, type Palette } from '@/constants/theme';
import { useReleases, type BarcodeSearch } from '@/context/releases';
import { useTexts, useTheme } from '@/context/settings';
import type { Release } from '@/types';
import { barcodeDigits, validateBarcode } from '@/utils/validation';

type Filtro = 'todo' | 'artista' | 'album' | 'sello' | 'codigo';

// El texto de cada filtro sale de texts.search.filters según el idioma.
const FILTROS: Filtro[] = ['todo', 'artista', 'album', 'sello', 'codigo'];

function coincide(release: Release, query: string, filtro: Exclude<Filtro, 'codigo'>) {
  const campos = {
    todo: [release.artist, release.title, release.label],
    artista: [release.artist],
    album: [release.title],
    sello: [release.label],
  }[filtro];
  // El sello puede venir vacío de Discogs: ese campo no cuenta.
  return campos.some((campo) => campo?.toLowerCase().includes(query) ?? false);
}

export default function BuscarScreen() {
  const { colors } = useTheme();
  const texts = useTexts();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const { releases, searchBarcode } = useReleases();
  const [query, setQuery] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todo');
  // En modo código el error se muestra al enviar o cuando ya se tipearon 12 dígitos, no mientras se escribe.
  const [codigoEnviado, setCodigoEnviado] = useState(false);

  const modoCodigo = filtro === 'codigo';
  const q = query.trim().toLowerCase();
  const errorCodigo = modoCodigo && q ? validateBarcode(query, texts.validation) : null;
  const mostrarErrorCodigo = errorCodigo !== null && (codigoEnviado || barcodeDigits(query).length >= 12);

  // Con un código válido se consulta Discogs a través del backend. Se guarda junto con el código buscado
  // para no mostrar la respuesta de un código anterior.
  const codigoValido = modoCodigo && q && !errorCodigo ? barcodeDigits(query) : null;
  const [porCodigo, setPorCodigo] = useState<(BarcodeSearch & { codigo: string }) | null>(null);
  useEffect(() => {
    if (!codigoValido) return;
    let cancelado = false;
    searchBarcode(codigoValido).then((r) => {
      if (!cancelado) setPorCodigo({ ...r, codigo: codigoValido });
    });
    return () => {
      cancelado = true;
    };
  }, [codigoValido, searchBarcode]);
  const respuesta = porCodigo?.codigo === codigoValido ? porCodigo : null;
  const buscandoCodigo = codigoValido !== null && respuesta === null;

  let resultados: Release[] = [];
  if (modoCodigo) resultados = respuesta?.releases ?? [];
  else if (q) resultados = releases.filter((r) => coincide(r, q, filtro));

  function cambiarFiltro(f: Filtro) {
    // Al entrar o salir del modo código el texto anterior ya no sirve.
    if ((f === 'codigo') !== modoCodigo) setQuery('');
    setCodigoEnviado(false);
    setFiltro(f);
  }

  function cambiarQuery(texto: string) {
    setQuery(texto);
    setCodigoEnviado(false);
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.top}>
        <Text style={styles.title}>{texts.search.title}</Text>

        <View style={[styles.searchBar, mostrarErrorCodigo && styles.searchBarError]}>
          <Ionicons name={modoCodigo ? 'barcode-outline' : 'search'} size={18} color={colors.muted} />
          <TextInput
            style={styles.input}
            value={query}
            onChangeText={cambiarQuery}
            placeholder={modoCodigo ? texts.search.placeholderCode : texts.search.placeholder}
            placeholderTextColor={colors.muted}
            autoCorrect={false}
            keyboardType={modoCodigo ? 'number-pad' : 'default'}
            returnKeyType="search"
            onSubmitEditing={() => setCodigoEnviado(true)}
          />
          {query.length > 0 && (
            <Pressable onPress={() => setQuery('')} hitSlop={8}>
              <Ionicons name="close-circle" size={18} color={colors.muted} />
            </Pressable>
          )}
        </View>

        <View style={styles.chips}>
          {FILTROS.map((f) => (
            <Chip
              key={f}
              label={texts.search.filters[f]}
              active={filtro === f}
              onPress={() => cambiarFiltro(f)}
            />
          ))}
        </View>

        {mostrarErrorCodigo && <Text style={styles.error}>{errorCodigo}</Text>}
        {respuesta?.sinConexion && (
          <Text style={styles.notice}>{respuesta.porLimite ? texts.catalog.discogsLimit : texts.catalog.discogsOffline}</Text>
        )}
      </View>

      <FlatList
        data={resultados}
        keyExtractor={(r) => r.id}
        renderItem={({ item }) => <ReleaseRow release={item} />}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          q ? (
            // undefined y no null: desde RN 0.88 ListEmptyComponent no acepta null.
            mostrarErrorCodigo || (modoCodigo && errorCodigo) ? undefined : (
              <Text style={styles.emptyText}>
                {buscandoCodigo
                  ? texts.catalog.searching
                  : modoCodigo
                    ? texts.search.noCodeResults
                    : texts.search.noResults(query)}
              </Text>
            )
          ) : (
            <View style={styles.empty}>
              <Ionicons name="disc-outline" size={56} color={colors.muted} />
              <Text style={styles.emptyText}>
                {texts.search.emptyHint}
              </Text>
              <PrimaryButton
                label={texts.search.scanButton}
                icon="barcode-outline"
                onPress={() => router.push('/escanear')}
              />
            </View>
          )
        }
      />
    </SafeAreaView>
  );
}

const createStyles = (colors: Palette) =>
  StyleSheet.create({
    safe: {
      flex: 1,
      backgroundColor: colors.bg,
    },
    top: {
      padding: spacing.lg,
      gap: spacing.md,
    },
    title: {
      color: colors.text,
      fontSize: fontSize.xl,
      fontWeight: '800',
    },
    searchBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    searchBarError: {
      borderColor: colors.primary,
    },
    error: {
      color: colors.primary,
      fontSize: fontSize.sm,
    },
    notice: {
      color: colors.muted,
      fontSize: fontSize.sm,
    },
    input: {
      flex: 1,
      paddingVertical: spacing.md,
      color: colors.text,
      fontSize: fontSize.base,
    },
    chips: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: spacing.sm,
    },
    list: {
      paddingHorizontal: spacing.lg,
      paddingBottom: spacing.xxl,
    },
    empty: {
      alignItems: 'center',
      gap: spacing.lg,
      marginTop: spacing.xxl,
    },
    emptyText: {
      color: colors.muted,
      fontSize: fontSize.base,
      textAlign: 'center',
      marginTop: spacing.lg,
    },
  });
