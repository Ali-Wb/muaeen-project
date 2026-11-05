// Types shared by client and server. The server is the only producer of these
// shapes; the client only reads them. RichText block types (CLAUDE.md G4) are
// added here when the agents are built.
export * from './api';
export * from './workspaces';
export * from './materials';
export * from './richText';
export * from './surahs';
export * from './arabic';
export * from './study';
export * from './termMatch';
export * from './onDemand';
export * from './live';
export * from './practice';
