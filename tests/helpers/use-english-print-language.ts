import { usePosSettingsStore } from '../../frontend/src/store/pos-settings';

// These renderer-parity fixtures assert English receipt labels explicitly.
usePosSettingsStore.setState({ language: 'en' });
