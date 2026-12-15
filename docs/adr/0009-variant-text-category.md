# 0009 · A variant says its text size as the observation does

Accepted 2026-12-15. A Variant had locale, width, height and appearance, so two renderings that differ only in text size were the same Variant: a provider could not list them apart and a client could not select one. Moonlight showed two equal rows per scene, one of them the largest text. [tide-xcode](https://github.com/sunfmin/tide-xcode) wrote an `id` of its own beside the fields, which a client on the generated bindings drops.

## Decision

A Variant has an optional `textCategory`, the name and words an Observation already has: the text size category, as the platform names it, such as `large` or `accessibility3`. One name on both lets a client compare the size it asked for with the one drawn. They may differ: a runtime whose text does not grow draws its own size, and its limitations say so.

A provider that lists two variants that differ only in `textCategory` selects each of them, and answers it in the state. Without the field, the provider says nothing of text size, as in 1.4.

The category stays an open string, as the observation's is, since platforms name their sizes differently. An opaque variant `id` in the profile was not chosen: it would tell two variants apart without saying how they differ.

The conformance scenario's shared variants carry no text size, because its names are the platform's. The suite instead looks in what the provider lists for variants that differ only in it, and skips the case, saying so, where there are none.

## Consumers

The field is a minor version, 1.5. Ask for `moonlight:profile` 1.5 to rely on it, since an older provider never writes it. Hand a listed variant back to Select whole, `textCategory` included.
