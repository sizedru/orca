import { withLiveCatalogListing } from '../../native-chat/agent-model-catalog/agent-model-catalog-entry'
import type { AcpStructuredOptions } from './acp-structured-options'
import { acpCatalogModels } from './acp-catalog-models'
import { acpSessionAcceptsImages } from '../protocol/acp-image-capability'

export async function readAcpLiveOptions(
  session: Parameters<typeof acpSessionAcceptsImages>[0] & {
    options: AcpStructuredOptions
    turns?: { readonly steersMail: boolean } | null
    permissionModes?: Readonly<Partial<Record<string, string>>>
  },
  permissionModes = session.permissionModes
) {
  const acceptsImages = await acpSessionAcceptsImages(session)
  // Only startup establishes config resolution; later reads may reflect changed picks.
  const read = session.options.read()
  const { catalogListing } = withLiveCatalogListing({
    ...read,
    models: acpCatalogModels(session.options.dialect, session.options)
  })
  const options = { ...read, catalogListing }
  const steering: 'inject' | 'queue' = session.turns?.steersMail ? 'inject' : 'queue'
  return {
    ...options,
    current: {
      ...options.current,
      reportedPermissionMode: session.options.reportedPermissionMode(permissionModes)
    },
    acceptsImages,
    steering
  }
}
