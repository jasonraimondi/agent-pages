import { anyUnsaved } from './sessions.ts';
import { state } from './state.ts';
import { SessionView } from './Session.view.tsx';

export function Session() {
  const { shown, empty, connectionStatus, updateAvailable } = state;
  return (
    <SessionView
      shown={shown}
      empty={empty}
      status={connectionStatus}
      updateAvailable={updateAvailable}
      isUnsaved={anyUnsaved()}
    />
  );
}
