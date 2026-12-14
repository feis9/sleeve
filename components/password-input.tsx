import { useMemo, useState, type ComponentProps } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { fontSize, radius, spacing, type Palette } from '@/constants/theme';
import { useTexts, useTheme } from '@/context/settings';
import { PASSWORD_MAX } from '@/utils/validation';

type Props = Omit<ComponentProps<typeof TextInput>, 'secureTextEntry' | 'style'> & {
  hasError?: boolean;
};

// Campo de contraseña con un botón para mostrarla u ocultarla. Arranca oculta.
export function PasswordInput({ hasError = false, ...input }: Props) {
  const { colors } = useTheme();
  const texts = useTexts();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [visible, setVisible] = useState(false);

  return (
    <View style={[styles.field, hasError && styles.fieldError]}>
      <TextInput
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={PASSWORD_MAX}
        {...input}
        style={styles.input}
        secureTextEntry={!visible}
      />
      <Pressable
        onPress={() => setVisible((v) => !v)}
        hitSlop={spacing.sm}
        accessibilityRole="button"
        accessibilityLabel={visible ? texts.passwordInput.hide : texts.passwordInput.show}
        style={styles.toggle}>
        <Ionicons name={visible ? 'eye-off-outline' : 'eye-outline'} size={22} color={colors.muted} />
      </Pressable>
    </View>
  );
}

const createStyles = (colors: Palette) =>
  StyleSheet.create({
    // Mismo aspecto que los demás campos del login y el registro.
    field: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.md,
      marginBottom: spacing.sm,
    },
    fieldError: {
      borderColor: colors.primary,
    },
    input: {
      flex: 1,
      paddingLeft: spacing.md,
      paddingVertical: spacing.md,
      color: colors.text,
      fontSize: fontSize.base,
    },
    toggle: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.md,
    },
  });
