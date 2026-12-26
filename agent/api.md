# API

createProvider returns accept(issuer, batch), read(view, scope, required, detail,
cursor?), disableOptimization() and close(). Bind the authenticated context on
construction. detail is count or ids. See dist/index.d.ts for all exported types.
