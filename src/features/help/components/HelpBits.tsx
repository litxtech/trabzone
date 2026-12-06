import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps, ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Badge, Card } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

import { HELP_CATEGORY_MAP, STATUS_META, URGENCY_META } from '../constants';
import type { HelpRequestStatus, HelpUrgency } from '../types';

type IconName = ComponentProps<typeof Ionicons>['name'];

type BadgeTone = 'primary' | 'success' | 'warning' | 'danger' | 'neutral' | 'accent';

const TONE_MAP: Record<'muted' | 'info' | 'success' | 'warning' | 'danger', BadgeTone> = {
  muted: 'neutral',
  info: 'primary',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
};

export function HelpStatusPill({ status }: { status: HelpRequestStatus }) {
  const meta = STATUS_META[status] ?? { label: status, tone: 'muted' as const };
  return <Badge label={meta.label} tone={TONE_MAP[meta.tone]} />;
}

export function HelpUrgencyBadge({ urgency }: { urgency: HelpUrgency }) {
  const meta = URGENCY_META[urgency] ?? URGENCY_META.normal;
  if (urgency === 'normal' || urgency === 'low') {
    return null;
  }
  return <Badge label={meta.label} tone={TONE_MAP[meta.tone]} />;
}

export function HelpCategoryIcon({
  category,
  size = 40,
}: {
  category: keyof typeof HELP_CATEGORY_MAP | string;
  size?: number;
}) {
  const { theme } = useTheme();
  const meta = HELP_CATEGORY_MAP[category as keyof typeof HELP_CATEGORY_MAP];
  return (
    <View
      style={[
        styles.categoryIcon,
        {
          width: size,
          height: size,
          borderRadius: size * 0.32,
          backgroundColor: theme.colors.primarySoft,
        },
      ]}
    >
      <Ionicons name={meta?.icon ?? 'help-buoy-outline'} size={size * 0.5} color={theme.colors.primaryDeep} />
    </View>
  );
}

export function HelpSection({
  title,
  subtitle,
  action,
  children,
  bare = false,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  bare?: boolean;
}) {
  const body = (
    <>
      <View style={styles.sectionHead}>
        <View style={styles.flex}>
          <AppText variant="title">{title}</AppText>
          {subtitle ? (
            <AppText variant="caption" color="textTertiary">
              {subtitle}
            </AppText>
          ) : null}
        </View>
        {action}
      </View>
      {children}
    </>
  );
  if (bare) {
    return <View style={styles.section}>{body}</View>;
  }
  return (
    <Card padding={16} style={styles.section}>
      {body}
    </Card>
  );
}

export function HelpStat({
  icon,
  value,
  label,
  tone,
}: {
  icon: IconName;
  value: string | number;
  label: string;
  tone?: 'primary' | 'accent' | 'success';
}) {
  const { theme } = useTheme();
  const color =
    tone === 'accent'
      ? theme.colors.accent
      : tone === 'success'
        ? theme.colors.success
        : theme.colors.primaryDeep;
  return (
    <View style={styles.stat}>
      <Ionicons name={icon} size={14} color={color} />
      <AppText variant="bodyStrong" style={{ color }}>
        {value}
      </AppText>
      <AppText variant="caption" color="textTertiary" align="center">
        {label}
      </AppText>
    </View>
  );
}

export function HelpEmptyState({
  icon,
  title,
  message,
  action,
}: {
  icon: IconName;
  title: string;
  message: string;
  action?: ReactNode;
}) {
  const { theme } = useTheme();
  return (
    <View style={[styles.empty, { borderColor: theme.colors.border }]}>
      <View style={[styles.emptyIcon, { backgroundColor: theme.colors.primarySoft }]}>
        <Ionicons name={icon} size={24} color={theme.colors.primaryDeep} />
      </View>
      <AppText variant="h3" align="center">
        {title}
      </AppText>
      <AppText variant="body" color="textSecondary" align="center">
        {message}
      </AppText>
      {action}
    </View>
  );
}

/** Ana merkezdeki iki ana aksiyon kartı (Yardım İste / Yardım Et). */
export function HelpPrimaryAction({
  icon,
  title,
  subtitle,
  onPress,
  tone = 'surface',
}: {
  icon: IconName;
  title: string;
  subtitle?: string;
  tone?: 'surface' | 'primary' | 'accent';
  onPress: () => void;
}) {
  const { theme } = useTheme();
  const accent =
    tone === 'primary'
      ? theme.colors.primary
      : tone === 'accent'
        ? theme.colors.accent
        : theme.colors.primaryDeep;
  const background =
    tone === 'primary'
      ? theme.colors.primarySoft
      : tone === 'accent'
        ? theme.colors.accentSoft
        : theme.colors.surface;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => [
        styles.primaryAction,
        { backgroundColor: background, borderColor: theme.colors.border, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <View style={[styles.primaryActionIcon, { backgroundColor: theme.colors.surfaceMuted }]}>
        <Ionicons name={icon} size={22} color={accent} />
      </View>
      <AppText variant="bodyStrong">{title}</AppText>
      {subtitle ? (
        <AppText variant="caption" color="textSecondary" align="center">
          {subtitle}
        </AppText>
      ) : null}
    </Pressable>
  );
}

export function HelpQuickRow({
  icon,
  label,
  hint,
  onPress,
}: {
  icon: IconName;
  label: string;
  hint?: string;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.quickRow,
        { borderColor: theme.colors.border, opacity: pressed ? 0.8 : 1 },
      ]}
    >
      <Ionicons name={icon} size={17} color={theme.colors.primaryDeep} />
      <View style={styles.flex}>
        <AppText variant="label">{label}</AppText>
        {hint ? (
          <AppText variant="caption" color="textTertiary">
            {hint}
          </AppText>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={15} color={theme.colors.textTertiary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  categoryIcon: { alignItems: 'center', justifyContent: 'center' },
  section: { gap: 12 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stat: { alignItems: 'center', gap: 2, minWidth: 72, flex: 1 },
  empty: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 28,
    paddingHorizontal: 18,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderStyle: 'dashed',
  },
  emptyIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  primaryAction: {
    flex: 1,
    alignItems: 'center',
    gap: 7,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 18,
    paddingHorizontal: 12,
  },
  primaryActionIcon: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
