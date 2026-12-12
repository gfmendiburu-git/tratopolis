# Recursos personalizados de Tratópolis

Coloca aquí los modelos GLB / glTF definitivos, sus texturas relativas y animaciones compartidas sin modificar código de reglas ni interfaz.

## Estructura esperada

```text
public/assets/custom/
├── manifest.json                     # Opcional: detecta nuevos personajes y ajusta escala/rotación/clips
├── animations/
│   ├── shared_locomotion.glb         # Clips compartidos: Idle, Walk, Run, Jump
│   └── shared_actions.glb
├── characters/
│   ├── paco/paco.glb                 # o paco.gltf + .bin + texturas relativas
│   ├── lucia/lucia.glb
│   └── ...
├── buildings/
│   ├── house.glb                     # Normalizado automáticamente a ≤ 0.38 × 0.38 × 0.40
│   └── hotel.glb                     # Normalizado automáticamente a ≤ 0.72 × 0.42 × 0.68
├── props/
│   ├── tree_large.glb
│   ├── tree_small.glb
│   ├── bench.glb
│   ├── bush_round.glb
│   ├── bush_tall.glb
│   ├── mailbox.glb
│   ├── cobble.glb
│   ├── fountain_mini.glb
│   └── lamppost.glb
└── ui/
    └── *.png
```

## Ejemplo de `manifest.json`

```json
{
  "shared_animation_bundles": ["animations/shared_locomotion.glb"],
  "characters": [
    {
      "id": "char_paco",
      "display_name": "Paco",
      "model_path": "characters/paco/paco.glb",
      "texture_path": "characters/paco/albedo.png",
      "scale_multiplier": 1.0,
      "rotation_y_deg": 0,
      "animation_files": ["animations/paco_extra.glb"],
      "animation_clips": {
        "idle": ["Idle_Toy"],
        "walk": ["Walk_Cycle"],
        "run": ["Run_Cycle"],
        "jump": ["Jump_Hop"]
      }
    },
    {
      "file": "characters/nuevo_vecino/don_sancho.glb"
    }
  ]
}
```

Todos los modelos cargados se centran automáticamente en su base (`y = 0`), se escalan proporcionalmente a las medidas del tablero y conservan acabados satinados de juguete (sin efecto metálico espejo).
