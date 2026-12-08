// Presets: what the IDE knows about each kind of project (Unreal, Blender, FL Studio, ...).
// A preset gives the AI short background on the tool, adds file types, and adds one-click actions.
// Actions either run a visible command in the terminal (cmd), open a page (url), or do work here (run).
(() => {
  const J = (...p) => ide.join(...p);
  const q = (s) => "'" + String(s).replace(/'/g, "''") + "'"; // PowerShell single-quoted text
  const ident = (s) => String(s || '').replace(/[^A-Za-z0-9_]/g, '').replace(/^[0-9]+/, '');
  const slug = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const any = (names, re) => names.some((n) => re.test(n));

  // An action that asks for a name and creates one file from a template.
  const tpl = (title, sub, { ask, def = '', file, body, clean = ident }) => ({
    title, sub,
    run: async (api, ctx) => {
      const name = clean(await api.ask(ask, def));
      if (!name) return;
      await api.newFile(J(ctx.folder, file(name, ctx)), body(name, ctx));
    },
  });
  const doc = (title, url) => ({ title: 'Docs: ' + title, sub: url.replace(/^https?:\/\//, ''), url });

  // ================= Unreal Engine =================
  const UE_CLASSES = [
    { label: 'Actor', p: 'A', parent: 'AActor', inc: 'GameFramework/Actor.h', kind: 'actor' },
    { label: 'Character', p: 'A', parent: 'ACharacter', inc: 'GameFramework/Character.h', kind: 'pawn' },
    { label: 'Pawn', p: 'A', parent: 'APawn', inc: 'GameFramework/Pawn.h', kind: 'pawn' },
    { label: 'Actor Component', p: 'U', parent: 'UActorComponent', inc: 'Components/ActorComponent.h', kind: 'component' },
    { label: 'Scene Component', p: 'U', parent: 'USceneComponent', inc: 'Components/SceneComponent.h', kind: 'component' },
    { label: 'Game Mode', p: 'A', parent: 'AGameModeBase', inc: 'GameFramework/GameModeBase.h', kind: 'plain' },
    { label: 'Player Controller', p: 'A', parent: 'APlayerController', inc: 'GameFramework/PlayerController.h', kind: 'plain' },
    { label: 'Game Instance', p: 'U', parent: 'UGameInstance', inc: 'Engine/GameInstance.h', kind: 'plain' },
    { label: 'Game Instance Subsystem', p: 'U', parent: 'UGameInstanceSubsystem', inc: 'Subsystems/GameInstanceSubsystem.h', kind: 'plain' },
    { label: 'Blueprint Function Library', p: 'U', parent: 'UBlueprintFunctionLibrary', inc: 'Kismet/BlueprintFunctionLibrary.h', kind: 'plain' },
    { label: 'Data Asset', p: 'U', parent: 'UDataAsset', inc: 'Engine/DataAsset.h', kind: 'plain', spec: 'BlueprintType' },
    { label: 'User Widget', note: 'add "UMG" to the module names in Build.cs', p: 'U', parent: 'UUserWidget', inc: 'Blueprint/UserWidget.h', kind: 'plain' },
    { label: 'Object', p: 'U', parent: 'UObject', inc: 'UObject/NoExportTypes.h', kind: 'plain', spec: 'Blueprintable' },
    { label: 'Interface', kind: 'interface' },
  ];
  function ueClass(c, name, mod) {
    const api = mod.toUpperCase() + '_API';
    if (c.kind === 'interface') {
      return {
        h: `#pragma once\n\n#include "CoreMinimal.h"\n#include "UObject/Interface.h"\n#include "${name}.generated.h"\n\nUINTERFACE(MinimalAPI, Blueprintable)\nclass U${name} : public UInterface\n{\n\tGENERATED_BODY()\n};\n\nclass ${api} I${name}\n{\n\tGENERATED_BODY()\n\npublic:\n};\n`,
        cpp: `#include "${name}.h"\n`,
      };
    }
    const cls = c.p + name;
    const spec = c.kind === 'component' ? 'ClassGroup=(Custom), meta=(BlueprintSpawnableComponent)' : (c.spec || '');
    let decl = '', impl = '';
    if (c.kind === 'actor' || c.kind === 'pawn') {
      decl = `\npublic:\n\t${cls}();\n\nprotected:\n\tvirtual void BeginPlay() override;\n\npublic:\n\tvirtual void Tick(float DeltaTime) override;\n`;
      impl = `\n${cls}::${cls}()\n{\n\tPrimaryActorTick.bCanEverTick = true;\n}\n\nvoid ${cls}::BeginPlay()\n{\n\tSuper::BeginPlay();\n}\n\nvoid ${cls}::Tick(float DeltaTime)\n{\n\tSuper::Tick(DeltaTime);\n}\n`;
      if (c.kind === 'pawn') {
        decl += `\n\tvirtual void SetupPlayerInputComponent(class UInputComponent* PlayerInputComponent) override;\n`;
        impl += `\nvoid ${cls}::SetupPlayerInputComponent(UInputComponent* PlayerInputComponent)\n{\n\tSuper::SetupPlayerInputComponent(PlayerInputComponent);\n}\n`;
      }
    } else if (c.kind === 'component') {
      decl = `\npublic:\n\t${cls}();\n\nprotected:\n\tvirtual void BeginPlay() override;\n\npublic:\n\tvirtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* ThisTickFunction) override;\n`;
      impl = `\n${cls}::${cls}()\n{\n\tPrimaryComponentTick.bCanEverTick = true;\n}\n\nvoid ${cls}::BeginPlay()\n{\n\tSuper::BeginPlay();\n}\n\nvoid ${cls}::TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* ThisTickFunction)\n{\n\tSuper::TickComponent(DeltaTime, TickType, ThisTickFunction);\n}\n`;
    }
    return {
      h: `#pragma once\n\n#include "CoreMinimal.h"\n#include "${c.inc}"\n#include "${name}.generated.h"\n\nUCLASS(${spec})\nclass ${api} ${cls} : public ${c.parent}\n{\n\tGENERATED_BODY()\n${decl}};\n`,
      cpp: `#include "${name}.h"\n${impl}`,
    };
  }
  const ueTarget = (name, type, mod) => `using UnrealBuildTool;\nusing System.Collections.Generic;\n\npublic class ${name}Target : TargetRules\n{\n\tpublic ${name}Target(TargetInfo Target) : base(Target)\n\t{\n\t\tType = TargetType.${type};\n\t\tDefaultBuildSettings = BuildSettingsVersion.Latest;\n\t\tIncludeOrderVersion = EngineIncludeOrderVersion.Latest;\n\t\tExtraModuleNames.Add("${mod}");\n\t}\n}\n`;
  const ueBuildCs = (mod) => `using UnrealBuildTool;\n\npublic class ${mod} : ModuleRules\n{\n\tpublic ${mod}(ReadOnlyTargetRules Target) : base(Target)\n\t{\n\t\tPCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;\n\n\t\tPublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine", "InputCore", "EnhancedInput" });\n\t}\n}\n`;
  const UE_GITIGNORE = '# Unreal Engine\nBinaries/\nDerivedDataCache/\nIntermediate/\nSaved/\nPackaged/\n.vs/\n*.sln\n*.suo\n*.VC.db\n*.opensdf\n*.sdf\n*.xcodeproj\n*.xcworkspace\n';
  const UE_PY = 'import unreal\n\n# Runs inside the Unreal Editor (Python Editor Script Plugin).\n# Example: list every Blueprint under /Game.\nregistry = unreal.AssetRegistryHelpers.get_asset_registry()\nfor asset in registry.get_assets_by_path("/Game", recursive=True):\n    if str(asset.asset_class_path.asset_name) == "Blueprint":\n        unreal.log(str(asset.package_name))\n';

  async function ueAddCode(api, ctx) {
    const i = ctx.info;
    const mod = ident(i.project);
    if (!mod) return api.flash('The project name cannot be used as a C++ module name.', true);
    const ok = await api.confirm(`Add C++ to ${i.project}?`, `This creates a Source folder with a "${mod}" game module and adds that module to ${i.project}.uproject. Blueprints keep working. After this, use "Build" (it needs Visual Studio with the C++ game tools installed).`);
    if (!ok) return false;
    const src = J(ctx.folder, 'Source');
    await api.write(J(src, mod + '.Target.cs'), ueTarget(mod, 'Game', mod));
    await api.write(J(src, mod + 'Editor.Target.cs'), ueTarget(mod + 'Editor', 'Editor', mod));
    await api.write(J(src, mod, mod + '.Build.cs'), ueBuildCs(mod));
    await api.write(J(src, mod, mod + '.h'), '#pragma once\n\n#include "CoreMinimal.h"\n');
    await api.write(J(src, mod, mod + '.cpp'), `#include "${mod}.h"\n#include "Modules/ModuleManager.h"\n\nIMPLEMENT_PRIMARY_GAME_MODULE(FDefaultGameModuleImpl, ${mod}, "${mod}");\n`);
    const json = JSON.parse((await api.read(i.uproject)).replace(/^﻿/, ''));
    json.Modules = [...(json.Modules || []), { Name: mod, Type: 'Runtime', LoadingPhase: 'Default' }];
    await api.write(i.uproject, JSON.stringify(json, null, '\t') + '\n');
    await api.reload();
    api.flash(`C++ module "${mod}" added. Next: New C++ class, then Build.`);
    return true;
  }
  async function ueNewClass(api, ctx) {
    if (!ctx.info.modules.length) {
      if (!(await ueAddCode(api, ctx))) return;
      ctx = api.ctx();
    }
    const i = ctx.info;
    const c = await api.pick('Parent class', UE_CLASSES.map((k) => ({ title: k.label, sub: k.note || k.parent || '', value: k })));
    if (!c) return;
    const mod = i.modules.length > 1 ? await api.pick('Module', i.modules.map((m) => ({ title: m, value: m }))) : i.modules[0];
    if (!mod) return;
    const name = ident(await api.ask(`${c.label} name, without the ${c.kind === 'interface' ? 'U/I' : c.p} prefix (example: Health${c.kind === 'component' ? 'Component' : ''})`, ''));
    if (!name) return;
    const dir = J(ctx.folder, 'Source', mod);
    const split = (await api.exists(J(dir, 'Public'))) === 'dir';
    const code = ueClass(c, name, mod);
    const h = J(dir, split ? 'Public' : '', name + '.h');
    if (!(await api.newFile(J(dir, split ? 'Private' : '', name + '.cpp'), code.cpp, true))) return;
    await api.newFile(h, code.h);
    api.flash(`${name} created. Build to compile it${c.note ? ' (' + c.note + ')' : ''}.`);
  }

  const unreal = {
    id: 'unreal', name: 'Unreal Engine', group: 'Game engines', blurb: 'C++ and Blueprint games, editor Python, build and package',
    exts: { '.uproject': 'json', '.uplugin': 'json', '.usf': 'cpp', '.ush': 'cpp' },
    detect: async (names) => any(names, /\.uproject$/i),
    probe: async (ctx, api) => {
      const up = ctx.entries.find((n) => /\.uproject$/i.test(n));
      if (!up) return { modules: [] };
      const uproject = J(ctx.folder, up);
      let json = {};
      try { json = JSON.parse((await api.read(uproject)).replace(/^﻿/, '')); } catch {}
      const assoc = String(json.EngineAssociation || '');
      const all = ctx.tools.unreal || [];
      const engine = all.find((e) => e.ids.includes(assoc)) || all.find((e) => e.version === assoc) || all[0] || null;
      const project = up.replace(/\.uproject$/i, '');
      const srcNames = (await api.list(J(ctx.folder, 'Source'))).map((e) => e.name);
      const edTarget = (srcNames.find((n) => /Editor\.Target\.cs$/i.test(n)) || '').replace(/\.Target\.cs$/i, '') || project + 'Editor';
      return {
        uproject, project, assoc, engine, edTarget,
        modules: (json.Modules || []).map((m) => m.Name).filter(Boolean),
        python: (json.Plugins || []).some((p) => p.Name === 'PythonScriptPlugin' && p.Enabled),
        live: (await api.exists(J(ctx.folder, '.mcp.json'))) === 'file',
        livePlugin: !!engine && !!(await api.exists(J(engine.dir, 'Engine', 'Plugins', 'Experimental', 'ModelContextProtocol', 'ModelContextProtocol.uplugin'))),
      };
    },
    context: (ctx) => {
      const i = ctx.info || {};
      const lines = [
        `This is an Unreal Engine ${i.engine ? i.engine.version : i.assoc || '5'} project${i.project ? ` named ${i.project}` : ''}.`,
        i.modules && i.modules.length ? `C++ game module(s): ${i.modules.join(', ')} under Source/. Export macro is <MODULE>_API in capitals.` : 'It is Blueprint-only so far (no Source folder).',
        'C++ rules: A prefix for Actors, U for UObjects, F for structs, E for enums, I for interfaces. Reflected types need UCLASS/USTRUCT/UENUM, GENERATED_BODY() and "<File>.generated.h" as the last include. Expose members with UPROPERTY/UFUNCTION. Use TObjectPtr, TArray, TMap, FString/FName/FText, UE_LOG; no std containers or raw new for UObjects (use NewObject/CreateDefaultSubobject/SpawnActor).',
        'New modules or plugins must be listed in the .Build.cs dependency lists. Config lives in Config/*.ini. Never edit Binaries, Intermediate, Saved or DerivedDataCache. .uasset and .umap files are binary: Blueprints, materials and levels are changed in the editor or with editor Python (import unreal), not by editing files.',
      ];
      if (i.live) lines.push(UE_LIVE);
      if (i.engine && i.modules && i.modules.length) lines.push(`Build command (PowerShell): & ${q(i.engine.build)} --% ${i.edTarget} Win64 Development -Project="${i.uproject}" -WaitMutex`);
      return lines.join('\n');
    },
    actions: (ctx) => {
      const i = ctx.info || {}, e = i.engine;
      if (!i.uproject) return [{ title: 'No .uproject file in this folder', sub: 'Open the folder that holds your .uproject', run: (api) => api.flash('Open the folder that holds your .uproject file.', true) }];
      const need = (cmd) => (e ? cmd : null);
      const hasCode = i.modules.length > 0;
      const P = `-Project="${i.uproject}"`;
      return [
        { title: 'Make a game with AI…', sub: i.live ? 'Pick a starting point. Claude or ChatGPT builds it in the open Unreal Editor' : 'Pick a starting point (turn on live control first so the AI can build it in the editor)', run: ueMakeGame },
        i.live
          ? { title: 'Check the live link to Unreal', sub: 'Is the editor open and listening?', run: ueLiveCheck }
          : { title: 'Turn on live Unreal control', sub: i.livePlugin ? 'Lets Claude and ChatGPT build levels, Blueprints and materials in the editor' : 'Needs Unreal Engine 5.8 or newer (its built-in AI link is missing in this engine)', run: ueLiveSetup },
        { title: 'Open project in Unreal Editor', sub: e ? `Unreal ${e.version}` : 'Unreal Engine not found', cmd: need(e && `Start-Process -FilePath ${q(e.editor)} -ArgumentList ${q('"' + i.uproject + '"')}`) },
        hasCode
          ? { title: 'Build (Development Editor)', sub: `${i.edTarget} · Win64`, cmd: need(e && `& ${q(e.build)} --% ${i.edTarget} Win64 Development ${P} -WaitMutex`) }
          : { title: 'Add C++ to this project', sub: 'Creates Source/ and a game module', run: ueAddCode },
        { title: 'New C++ class…', sub: 'Actor, Component, Character, Game Mode, Widget, Interface…', run: ueNewClass },
        hasCode && { title: 'Generate Visual Studio project files', sub: i.project + '.sln', cmd: need(e && `& ${q(e.build)} --% -projectfiles ${P} -game -progress${e.installed ? ' -rocket' : ' -engine'}`) },
        { title: 'Package for Windows (Development)', sub: 'Build, cook and pak into Packaged/', cmd: need(e && `& ${q(e.uat)} --% BuildCookRun ${P} -noP4 -platform=Win64 -clientconfig=Development -build -cook -stage -pak -archive -archivedirectory="${J(ctx.folder, 'Packaged')}"`) },
        { title: 'Run open Python file in Unreal (no window)', sub: i.python ? 'UnrealEditor-Cmd -run=pythonscript' : 'Needs the Python Editor Script Plugin enabled', cmd: need(e && ctx.active && /\.py$/i.test(ctx.active) ? `& ${q(e.editorCmd)} --% "${i.uproject}" -run=pythonscript -script="${ctx.active}"` : null), why: 'Open a .py file first.' },
        tpl('New editor Python script…', 'import unreal', { ask: 'Script name', def: 'list_blueprints', clean: slug, file: (n) => J('Scripts', n + '.py'), body: () => UE_PY }),
        { title: 'Open latest editor log', sub: 'Saved/Logs', run: async (api) => { const f = J(ctx.folder, 'Saved', 'Logs', i.project + '.log'); if ((await api.exists(f)) === 'file') api.open(f); else api.flash('No log yet. Open the project in Unreal once.', true); } },
        { title: 'Add Unreal .gitignore', sub: 'Ignores Binaries, Intermediate, Saved, DerivedDataCache', run: (api) => api.newFile(J(ctx.folder, '.gitignore'), UE_GITIGNORE) },
        doc('Unreal C++ API', 'https://dev.epicgames.com/documentation/en-us/unreal-engine/API'),
        doc('Unreal Python API', 'https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api'),
      ].filter(Boolean);
    },
  };

  // ---- live control of the Unreal Editor (Unreal's own MCP server), and game starters ----
  const UE_LIVE = 'LIVE EDITOR: this project has a live link to the Unreal Editor (tools from the "unreal-mcp" server). When those tools are available, the editor is open and you can build the game directly: create and open levels, spawn and arrange actors, make and edit Blueprints, materials, input and UI, run editor Python, and read the output log. Work in small steps: look at what exists first, make a change, then check the result (read it back or capture the viewport) before the next step. Save what you create. Put new assets under /Game in clearly named folders. If the unreal tools are NOT available, the editor is closed: say so and ask the user to use "Open project in Unreal Editor" from the preset tools, then try again. Never claim something was built in the editor unless a tool call confirmed it.';
  const UE_GAMES = [
    ['Third-person adventure starter', 'Create a small third-person adventure: a new level with a lit landscape or floor, a playable third-person character with camera, a few platforms to jump on, and a goal object that shows a "You win" message when touched.'],
    ['First-person shooter arena', 'Create a first-person arena: a walled arena level with cover blocks and lighting, a first-person player that can move, look and shoot a simple projectile, and a few target actors that disappear and add to a score when hit.'],
    ['Top-down coin collector', 'Create a top-down game: a flat level with walls, a player pawn seen from above, coins scattered around that spin and can be collected, a score counter on screen, and a win message when all coins are collected.'],
    ['Endless runner', 'Create an endless runner: a character that runs forward automatically, lanes to switch between, floor tiles that spawn ahead and are removed behind, obstacles to dodge, and a distance score on screen.'],
    ['Maze level', 'Build a playable maze level out of wall meshes, about 15 by 15 cells with one entrance and one exit, good lighting, a player start at the entrance and a goal trigger at the exit.'],
    ['Medieval town', 'Build a small medieval town in the current level: a handful of houses of different sizes, a central square, a surrounding wall with a gate, a tower, streets between the buildings, and warm evening lighting.'],
    ['Castle and bridge', 'Build a castle scene: a fortress with corner towers, walls and a keep, a moat, and a bridge leading to the gate. Use basic shapes and materials and light the scene well.'],
    ['Health and damage system', 'Add a health system to the player character Blueprint: a Health variable, a function to apply damage and one to heal, death handling when health reaches zero, and a simple health bar widget on screen.'],
    ['Main menu', 'Create a main menu: a menu level, a widget with Play and Quit buttons and the game title, and the logic to open the first game level when Play is pressed.'],
    ['Describe your own game…', ''],
  ];
  async function ueMakeGame(api, ctx) {
    const pick = await api.pick('What should the AI build?', UE_GAMES.map((g) => ({ title: g[0], sub: g[1].slice(0, 90), value: g })));
    if (!pick) return;
    let text = pick[1];
    if (!text) { text = (await api.ask('Describe the game in a sentence or two', '') || '').trim(); if (!text) return; }
    const live = (ctx.info || {}).live;
    api.compose(text + (live ? '\n\nBuild it in the open Unreal Editor using the live Unreal tools. First check what already exists in the project, tell me your plan in a few lines, then build it step by step and check each step.' : '\n\nThere is no live link to the editor yet, so write what can be written as files (C++ classes, editor Python scripts) and tell me exactly what to do in the editor.'));
  }
  async function ueLiveCheck(api, ctx) {
    const list = await ide.acp.mcp(ctx.folder);
    if (!list.length) return api.flash('This project has no local tool server in its .mcp.json.', true);
    const up = list.filter((s) => s.up);
    api.flash(up.length ? `Unreal is connected (${up.map((s) => s.name).join(', ')}). Claude and ChatGPT can now build in the editor.` : 'Unreal is not answering. Open this project in the Unreal Editor (preset tools: Open project in Unreal Editor) and wait until it has loaded.', !up.length);
  }
  // Turns on Unreal's own AI link for this project: enables the plugins, starts its server with the editor, and writes .mcp.json.
  async function ueLiveSetup(api, ctx) {
    const i = ctx.info || {};
    if (!i.livePlugin) return api.flash('This Unreal Engine version does not include the AI link (it arrived in Unreal Engine 5.8). Install 5.8 or newer and switch the project to it.', true);
    if (!(await api.confirm('Turn on live Unreal control for this project?', 'This enables Unreal\'s Model Context Protocol and Editor Toolset plugins in the .uproject file, makes the editor start its tool server on this PC (127.0.0.1, port 8000), and adds a .mcp.json file. Close the Unreal Editor first if this project is open.'))) return;
    let json;
    try { json = JSON.parse((await api.read(i.uproject)).replace(/^\uFEFF/, '')); } catch { return api.flash('Could not read the .uproject file.', true); }
    json.Plugins = json.Plugins || [];
    for (const name of ['ModelContextProtocol', 'EditorToolset', 'AllToolsets', 'PythonScriptPlugin']) { const p = json.Plugins.find((x) => x.Name === name); if (p) p.Enabled = true; else json.Plugins.push({ Name: name, Enabled: true }); }
    await api.write(i.uproject, JSON.stringify(json, null, '\t') + '\n');
    const ini = J(ctx.folder, 'Config', 'DefaultEditorPerProjectUserSettings.ini');
    let cur = ''; try { cur = await api.read(ini); } catch {}
    if (!/ModelContextProtocolSettings/.test(cur)) await api.write(ini, (cur ? cur.replace(/\s*$/, '\n\n') : '') + '[/Script/ModelContextProtocolEngine.ModelContextProtocolSettings]\nbAutoStartServer=True\nServerPortNumber=8000\nServerUrlPath=/mcp\nbEnableToolSearch=True\n');
    await api.write(J(ctx.folder, '.mcp.json'), JSON.stringify({ mcpServers: { 'unreal-mcp': { type: 'http', url: 'http://127.0.0.1:8000/mcp' } } }, null, 2) + '\n');
    api.flash('Live Unreal control is on. Open the project in the Unreal Editor, then ask Claude or ChatGPT to build something.');
    if (api.refreshPreset) api.refreshPreset();
  }

  // ================= Blender =================
  const BL_ADDON = (id, title) => `bl_info = {
    "name": "${title}",
    "author": "You",
    "version": (1, 0, 0),
    "blender": (4, 2, 0),
    "location": "View3D > Sidebar > ${title}",
    "description": "${title}",
    "category": "Object",
}

import bpy


class ${ident(id).toUpperCase()}_OT_run(bpy.types.Operator):
    """Move the selected objects up by one unit"""
    bl_idname = "${id}.run"
    bl_label = "${title}"
    bl_options = {"REGISTER", "UNDO"}

    amount: bpy.props.FloatProperty(name="Amount", default=1.0)

    @classmethod
    def poll(cls, context):
        return bool(context.selected_objects)

    def execute(self, context):
        for obj in context.selected_objects:
            obj.location.z += self.amount
        return {"FINISHED"}


class ${ident(id).toUpperCase()}_PT_panel(bpy.types.Panel):
    bl_label = "${title}"
    bl_idname = "${ident(id).toUpperCase()}_PT_panel"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "${title}"

    def draw(self, context):
        self.layout.operator(${ident(id).toUpperCase()}_OT_run.bl_idname)


classes = (${ident(id).toUpperCase()}_OT_run, ${ident(id).toUpperCase()}_PT_panel)


def register():
    for cls in classes:
        bpy.utils.register_class(cls)


def unregister():
    for cls in reversed(classes):
        bpy.utils.unregister_class(cls)


if __name__ == "__main__":
    register()
`;
  const BL_MANIFEST = (id, title) => `schema_version = "1.0.0"\n\nid = "${id}"\nversion = "1.0.0"\nname = "${title}"\ntagline = "${title}"\nmaintainer = "You"\ntype = "add-on"\n\nblender_version_min = "4.2.0"\n\nlicense = [\n  "SPDX:GPL-3.0-or-later",\n]\n`;
  const BL_SCRIPT = 'import bpy\n\n# Runs in Blender. Example: add a cube and give every mesh a bevel modifier.\nbpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, 1))\n\nfor obj in bpy.data.objects:\n    if obj.type == "MESH" and "Bevel" not in obj.modifiers:\n        mod = obj.modifiers.new(name="Bevel", type="BEVEL")\n        mod.width = 0.02\n        mod.segments = 3\n\nprint("Meshes:", [o.name for o in bpy.data.objects if o.type == "MESH"])\n';
  const BL_OPERATOR = (n) => `import bpy\n\n\nclass OBJECT_OT_${n}(bpy.types.Operator):\n    """Describe what this does"""\n    bl_idname = "object.${n}"\n    bl_label = "${n.replace(/_/g, ' ')}"\n    bl_options = {"REGISTER", "UNDO"}\n\n    @classmethod\n    def poll(cls, context):\n        return context.active_object is not None\n\n    def execute(self, context):\n        self.report({"INFO"}, f"Ran on {context.active_object.name}")\n        return {"FINISHED"}\n\n\ndef register():\n    bpy.utils.register_class(OBJECT_OT_${n})\n\n\ndef unregister():\n    bpy.utils.unregister_class(OBJECT_OT_${n})\n\n\nif __name__ == "__main__":\n    register()\n`;
  const blender = {
    id: 'blender', name: 'Blender', group: '3D and video', blurb: 'Python add-ons and scripts (bpy), run scripts in Blender',
    exts: { '.toml': 'ini' },
    detect: async (names, api) => any(names, /\.blend$|^blender_manifest\.toml$/i) || (names.includes('__init__.py') && /bl_info|import bpy/.test(await api.readRel('__init__.py'))),
    probe: async (ctx) => ({ exe: (ctx.tools.blender[0] || {}).exe || '', version: (ctx.tools.blender[0] || {}).version || '' }),
    context: (ctx) => [
      `This project is for Blender${ctx.info && ctx.info.version ? ' ' + ctx.info.version : ''} (Python API: bpy).`,
      'Rules: prefer bpy.data and direct property access over bpy.ops in loops; bpy.ops needs the right context (use context.temp_override). Operators subclass bpy.types.Operator with bl_idname like "object.my_op", bl_label, and execute() returning {"FINISHED"}; panels subclass bpy.types.Panel with bl_space_type/bl_region_type/bl_category. Class names follow CATEGORY_OT_name / CATEGORY_PT_name. Every class is registered in register() and removed in unregister(). Properties are declared as annotations (name: bpy.props.FloatProperty(...)).',
      'Blender 4.2+ add-ons are extensions with a blender_manifest.toml next to __init__.py; older versions use the bl_info dict. Use mathutils for vectors and matrices and bmesh for mesh edits. .blend files are binary and are changed by running Python in Blender, not by editing files.',
    ].join('\n'),
    actions: (ctx) => {
      const exe = ctx.info && ctx.info.exe ? q(ctx.info.exe) : 'blender';
      const py = ctx.active && /\.py$/i.test(ctx.active) ? ctx.active : '';
      const found = ctx.info && ctx.info.exe;
      return [
        { title: 'Run open file in Blender', sub: found ? `Blender ${ctx.info.version}` : 'Blender not found in Program Files: uses "blender" from PATH', cmd: py && `& ${exe} --python ${q(py)}`, why: 'Open a .py file first.' },
        { title: 'Run open file in Blender, no window', sub: 'Output shows in the terminal', cmd: py && `& ${exe} --background --python-exit-code 1 --python ${q(py)}`, why: 'Open a .py file first.' },
        { title: 'Open a .blend file…', sub: 'From this project', run: async (api) => {
          const files = (await api.walk()).filter((f) => /\.blend$/i.test(f));
          if (!files.length) return api.flash('No .blend files in this project.', true);
          const f = files.length === 1 ? files[0] : await api.pick('Open in Blender', files.map((x) => ({ title: ide.basename(x), sub: ide.relative(ctx.folder, x), value: x })));
          if (f) api.terminal(`Start-Process -FilePath ${exe} -ArgumentList ${q('"' + f + '"')}`);
        } },
        { title: 'New add-on…', sub: '__init__.py with an operator and panel, plus blender_manifest.toml', run: async (api) => {
          const title = (await api.ask('Add-on name', 'My Tool') || '').trim();
          const id = slug(title);
          if (!id) return;
          if (!(await api.newFile(J(ctx.folder, id, 'blender_manifest.toml'), BL_MANIFEST(id, title.replace(/"/g, '')), true))) return;
          await api.newFile(J(ctx.folder, id, '__init__.py'), BL_ADDON(id, title.replace(/"/g, '')));
        } },
        tpl('New operator file…', 'bpy.types.Operator', { ask: 'Operator name (lower_case)', def: 'my_operator', clean: slug, file: (n) => n + '.py', body: BL_OPERATOR }),
        tpl('New script…', 'A plain bpy script', { ask: 'Script name', def: 'script', clean: slug, file: (n) => n + '.py', body: () => BL_SCRIPT }),
        { title: 'Build extension zip (Blender 4.2+)', sub: 'blender --command extension build', run: async (api) => {
          const dirs = (await api.walk()).filter((f) => /blender_manifest\.toml$/i.test(f)).map((f) => ide.dirname(f));
          if (!dirs.length) return api.flash('No blender_manifest.toml in this project. Use "New add-on" first.', true);
          const d = dirs.length === 1 ? dirs[0] : await api.pick('Which add-on', dirs.map((x) => ({ title: ide.basename(x), sub: x, value: x })));
          if (d) api.terminal(`& ${exe} --command extension build --source-dir ${q(d)} --output-dir ${q(ctx.folder)}`);
        } },
        doc('Blender Python API', 'https://docs.blender.org/api/current/'),
        doc('Blender extensions', 'https://docs.blender.org/manual/en/latest/advanced/extensions/getting_started.html'),
      ];
    },
  };

  // ================= FL Studio =================
  const FL_DEVICE = (n) => `# name=${n}\n# url=\n\nimport transport\nimport mixer\nimport channels\nimport ui\nimport midi\nimport device\n\n\ndef OnInit():\n    print("${n} ready on port", device.getPortNumber())\n\n\ndef OnDeInit():\n    pass\n\n\ndef OnMidiMsg(event):\n    event.handled = False\n    if event.midiId == midi.MIDI_CONTROLCHANGE:\n        if event.data1 == 7:  # CC 7 moves the master volume\n            mixer.setTrackVolume(0, event.data2 / 127)\n            event.handled = True\n    elif event.midiId == midi.MIDI_NOTEON and event.data2 > 0:\n        if event.data1 == 60:  # middle C starts and stops playback\n            transport.start()\n            event.handled = True\n`;
  const FL_PIANO = (n) => `import flpianoroll as flp\nimport random\n\n\ndef createDialog():\n    form = flp.ScriptDialog("${n}", "Randomly nudges the velocity of each note.")\n    form.AddInputKnob("Amount", 0.2, 0.0, 1.0)\n    return form\n\n\ndef apply(form):\n    amount = form.GetInputValue("Amount")\n    for i in range(flp.score.noteCount):\n        note = flp.score.getNote(i)\n        note.velocity = max(0.0, min(1.0, note.velocity + random.uniform(-amount, amount) * 0.5))\n`;
  const flstudio = {
    id: 'flstudio', name: 'FL Studio', group: 'Music and audio', blurb: 'MIDI controller scripts and piano roll scripts (Python)',
    exts: { '.pyscript': 'python' },
    detect: async (names) => any(names, /\.flp$|\.pyscript$|^device_.*\.py$/i),
    probe: async (ctx) => ({ exe: (ctx.tools.fl[0] || {}).exe || '', version: (ctx.tools.fl[0] || {}).version || '', data: ctx.tools.flData }),
    context: () => [
      'This project is for FL Studio scripting in Python.',
      'MIDI controller scripts: a file named device_<Name>.py in Documents/Image-Line/FL Studio/Settings/Hardware/<Name>/, first line "# name=<Name>". FL calls OnInit, OnDeInit, OnMidiMsg(event), OnControlChange, OnNoteOn, OnRefresh(flags), OnIdle. Set event.handled = True when you consume a message. Modules: transport, mixer, channels, patterns, playlist, plugins, ui, device, midi, general, arrangement. Mixer track 0 is the master; volumes are 0.0 to 1.0.',
      'Piano roll scripts: a .pyscript file in Documents/Image-Line/FL Studio/Settings/Piano roll scripts/. It defines createDialog() returning flp.ScriptDialog and apply(form); notes come from flpianoroll.score (noteCount, getNote, addNote, deleteNote) with number, time (ticks), length, velocity (0 to 1), pan, selected.',
      'FL runs its own embedded Python: only the standard library and FL modules, no pip packages. .flp project files are binary.',
    ].join('\n'),
    actions: (ctx) => {
      const i = ctx.info || {};
      const install = async (api) => {
        const f = ctx.active || '';
        const base = ide.basename(f);
        let to = '';
        if (/^device_.*\.py$/i.test(base)) to = J(i.data, 'Settings', 'Hardware', base.replace(/^device_|\.py$/gi, ''), base);
        else if (/\.pyscript$/i.test(base)) to = J(i.data, 'Settings', 'Piano roll scripts', base);
        else return api.flash('Open a device_<Name>.py or .pyscript file first.', true);
        if ((await api.exists(to)) && !(await api.confirm('Replace the copy in FL Studio?', to))) return;
        await api.write(to, await api.read(f));
        api.flash(`Copied to ${to}. In FL Studio: ${/pyscript$/i.test(base) ? 'piano roll menu > Scripts' : 'Options > MIDI settings > Controller type, then View > Script output'}.`);
      };
      return [
        { title: 'New MIDI controller script…', sub: 'device_<Name>.py', run: async (api) => { const n = ident(await api.ask('Controller name', 'MyController')); if (n) await api.newFile(J(ctx.folder, n, `device_${n}.py`), FL_DEVICE(n)); } },
        tpl('New piano roll script…', '<Name>.pyscript', { ask: 'Script name', def: 'Humanize', file: (n) => n + '.pyscript', body: FL_PIANO }),
        { title: 'Install open script into FL Studio', sub: 'Copies it into your FL Studio user folder', run: install },
        { title: 'Show FL Studio scripts folder', sub: i.data || '', run: (api) => api.reveal(J(i.data, 'Settings')) },
        { title: 'Start FL Studio', sub: i.exe ? `FL Studio ${i.version}` : 'FL Studio not found on this PC', cmd: i.exe ? `Start-Process -FilePath ${q(i.exe)}` : null, why: 'FL Studio was not found in Program Files.' },
        doc('FL Studio MIDI scripting', 'https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/midi_scripting.htm'),
        doc('FL Studio piano roll scripting', 'https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/pianoroll_scripting.htm'),
      ];
    },
  };

  // ================= lighter presets =================
  const UNITY_MONO = (n) => `using UnityEngine;\n\npublic class ${n} : MonoBehaviour\n{\n    [SerializeField] private float speed = 5f;\n\n    private void Awake()\n    {\n    }\n\n    private void Update()\n    {\n        transform.Translate(Vector3.forward * speed * Time.deltaTime);\n    }\n}\n`;
  const UNITY_SO = (n) => `using UnityEngine;\n\n[CreateAssetMenu(fileName = "${n}", menuName = "Game/${n}")]\npublic class ${n} : ScriptableObject\n{\n    public string displayName;\n    public int value;\n}\n`;
  const unity = {
    id: 'unity', name: 'Unity', group: 'Game engines', blurb: 'C# scripts, ScriptableObjects, open in the Unity editor',
    detect: async (names) => names.includes('assets') && names.includes('projectsettings'),
    probe: async (ctx, api) => {
      const v = ((await api.readRel('ProjectSettings/ProjectVersion.txt')).match(/m_EditorVersion:\s*(\S+)/) || [])[1] || '';
      const ed = ctx.tools.unity.find((u) => u.version === v) || null;
      return { version: v, exe: ed ? ed.exe : '' };
    },
    context: (ctx) => `This is a Unity ${ctx.info && ctx.info.version ? ctx.info.version + ' ' : ''}project in C#.\nRules: scripts live under Assets/ and the file name must match the class name. Gameplay classes derive from MonoBehaviour (Awake, Start, Update, FixedUpdate for physics, OnEnable/OnDisable); data assets derive from ScriptableObject with [CreateAssetMenu]. Use [SerializeField] private fields instead of public ones, cache GetComponent results, avoid Find and allocations in Update. Editor-only code goes in an Editor folder. Never edit Library, Temp, Obj or .meta files by hand; scenes and prefabs are YAML but should be changed in the editor.`,
    actions: (ctx) => [
      { title: 'Open project in Unity', sub: ctx.info.exe ? `Unity ${ctx.info.version}` : `Unity ${ctx.info.version || ''} not found in Unity Hub's folder`, cmd: ctx.info.exe ? `Start-Process -FilePath ${q(ctx.info.exe)} -ArgumentList ${q('-projectPath "' + ctx.folder + '"')}` : null, why: 'That Unity version was not found. Open the project from Unity Hub.' },
      tpl('New MonoBehaviour…', 'Assets/Scripts', { ask: 'Class name', def: 'PlayerMover', file: (n) => J('Assets', 'Scripts', n + '.cs'), body: UNITY_MONO }),
      tpl('New ScriptableObject…', 'Assets/Scripts', { ask: 'Class name', def: 'ItemData', file: (n) => J('Assets', 'Scripts', n + '.cs'), body: UNITY_SO }),
      doc('Unity scripting API', 'https://docs.unity3d.com/ScriptReference/'),
    ],
  };

  const GD_SCRIPT = 'extends Node2D\n\n@export var speed: float = 200.0\n\n\nfunc _ready() -> void:\n\tpass\n\n\nfunc _process(delta: float) -> void:\n\tposition.x += speed * delta\n';
  const godot = {
    id: 'godot', name: 'Godot', group: 'Game engines', blurb: 'GDScript and C#, run the project',
    exts: { '.gd': 'python', '.tscn': 'ini', '.tres': 'ini', '.godot': 'ini' },
    detect: async (names) => names.includes('project.godot'),
    context: () => 'This is a Godot 4 project.\nRules: GDScript is indented with tabs and typed where possible (var hp: int = 10, func f() -> void). Scripts extend a node type; use _ready, _process(delta), _physics_process(delta), signals (signal died, died.emit(), node.died.connect(fn)), @export for inspector fields and @onready for node references ($Path or %UniqueName). Paths start with res:// . Scenes (.tscn) and resources (.tres) are text but are normally edited in the Godot editor; do not edit the .godot folder.',
    actions: () => [
      { title: 'Run project', sub: 'godot --path . (needs godot on PATH)', cmd: 'godot --path .' },
      { title: 'Open in Godot editor', sub: 'godot -e --path .', cmd: 'godot -e --path .' },
      tpl('New GDScript…', 'extends Node2D', { ask: 'Script name', def: 'player', clean: slug, file: (n) => n + '.gd', body: () => GD_SCRIPT }),
      doc('Godot class reference', 'https://docs.godotengine.org/en/stable/classes/index.html'),
    ],
  };

  const roblox = {
    id: 'roblox', name: 'Roblox (Luau)', group: 'Game engines', blurb: 'Luau scripts with Rojo',
    exts: { '.luau': 'lua' },
    detect: async (names) => names.includes('default.project.json') || any(names, /\.rbxlx?$/i),
    context: () => 'This is a Roblox project written in Luau, synced into Roblox Studio with Rojo (default.project.json maps folders to services).\nRules: get services with game:GetService("Players") etc. Server code runs in ServerScriptService (*.server.luau), client code in StarterPlayerScripts (*.client.luau), shared modules in ReplicatedStorage (ModuleScripts that return a table). Never trust the client: validate every RemoteEvent/RemoteFunction argument on the server. Use task.wait/task.spawn, not wait/spawn. Use type annotations and --!strict where practical.',
    actions: () => [
      { title: 'Rojo: serve', sub: 'Live-sync into Roblox Studio (needs rojo installed)', cmd: 'rojo serve' },
      { title: 'Rojo: build place file', sub: 'game.rbxlx', cmd: 'rojo build -o game.rbxlx' },
      tpl('New ModuleScript…', 'src/shared', { ask: 'Module name', def: 'Inventory', file: (n) => J('src', 'shared', n + '.luau'), body: (n) => `--!strict\nlocal ${n} = {}\n\nfunction ${n}.new()\n\tlocal self = setmetatable({}, { __index = ${n} })\n\treturn self\nend\n\nreturn ${n}\n` }),
      doc('Roblox engine API', 'https://create.roblox.com/docs/reference/engine'),
    ],
  };

  const minecraft = {
    id: 'minecraft', name: 'Minecraft mod or plugin', group: 'Game engines', blurb: 'Java with Gradle: Fabric, NeoForge or Paper',
    detect: async (names, api) => (names.includes('build.gradle') || names.includes('build.gradle.kts')) && !!((await api.existsRel('src/main/resources/fabric.mod.json')) || (await api.existsRel('src/main/resources/plugin.yml')) || (await api.existsRel('src/main/resources/paper-plugin.yml')) || (await api.existsRel('src/main/resources/META-INF/neoforge.mods.toml'))),
    context: () => 'This is a Minecraft Java project built with Gradle (a Fabric or NeoForge mod, or a Paper/Spigot server plugin; check src/main/resources for fabric.mod.json, neoforge.mods.toml or plugin.yml to see which).\nRules: match the Minecraft and loader versions in gradle.properties; APIs change between versions, so say which version an answer is for. Keep client-only code out of server paths. For plugins, register listeners and commands in onEnable and declare commands in plugin.yml. Never block the main server thread with I/O.',
    actions: () => [
      { title: 'Gradle: build', sub: 'Jar goes to build/libs', cmd: '.\\gradlew build' },
      { title: 'Gradle: run client', sub: 'Fabric and NeoForge mods', cmd: '.\\gradlew runClient' },
      { title: 'Gradle: run server', sub: '', cmd: '.\\gradlew runServer' },
    ],
  };

  const web = {
    id: 'web', name: 'Web app (Node.js)', group: 'Code', blurb: 'npm scripts for JavaScript and TypeScript projects',
    detect: async (names) => names.includes('package.json'),
    probe: async (ctx, api) => { try { return { scripts: Object.keys(JSON.parse(await api.readRel('package.json')).scripts || {}) }; } catch { return { scripts: [] }; } },
    context: (ctx) => `This is a Node.js / web project (see package.json).${ctx.info && ctx.info.scripts && ctx.info.scripts.length ? ' npm scripts: ' + ctx.info.scripts.join(', ') + '.' : ''}\nRules: match the module style already in use (import vs require), the existing framework and its version, and the existing formatter. Do not add a dependency when the platform or an installed package already covers it.`,
    actions: (ctx) => [{ title: 'npm install', sub: '', cmd: 'npm install' }, ...((ctx.info && ctx.info.scripts) || []).slice(0, 12).map((s) => ({ title: `npm run ${s}`, sub: 'package.json script', cmd: `npm run ${s}` }))],
  };

  const python = {
    id: 'python', name: 'Python', group: 'Code', blurb: 'Run files, virtual environment, pip',
    detect: async (names) => names.includes('pyproject.toml') || names.includes('requirements.txt') || names.includes('setup.py'),
    context: () => 'This is a Python project.\nRules: use type hints, pathlib and f-strings; keep to the standard library unless a dependency is already listed in requirements.txt or pyproject.toml; guard scripts with if __name__ == "__main__".',
    actions: (ctx) => [
      { title: 'Run open file', sub: 'python <file>', cmd: ctx.active && /\.py$/i.test(ctx.active) ? `python ${q(ctx.active)}` : null, why: 'Open a .py file first.' },
      { title: 'Create virtual environment', sub: '.venv', cmd: 'python -m venv .venv' },
      { title: 'Install requirements', sub: 'pip install -r requirements.txt', cmd: 'python -m pip install -r requirements.txt' },
      { title: 'Run tests', sub: 'pytest', cmd: 'python -m pytest' },
    ],
  };

  const REAPER_LUA = 'reaper.Undo_BeginBlock()\n\nlocal count = reaper.CountSelectedMediaItems(0)\nfor i = 0, count - 1 do\n  local item = reaper.GetSelectedMediaItem(0, i)\n  local pos = reaper.GetMediaItemInfo_Value(item, "D_POSITION")\n  reaper.ShowConsoleMsg(string.format("item %d at %.3f s\\n", i + 1, pos))\nend\n\nreaper.UpdateArrange()\nreaper.Undo_EndBlock("My script", -1)\n';
  const reaper = {
    id: 'reaper', name: 'REAPER', group: 'Music and audio', blurb: 'ReaScript in Lua',
    detect: async (names) => any(names, /\.rpp$/i),
    context: () => 'This project holds REAPER ReaScripts written in Lua.\nRules: all API calls are on the global reaper table (reaper.CountSelectedMediaItems(0), reaper.GetTrack(0, i), reaper.ShowConsoleMsg). Project 0 means the current project. Wrap changes in reaper.Undo_BeginBlock() / reaper.Undo_EndBlock(name, -1) and call reaper.UpdateArrange() after edits. Long-running scripts use reaper.defer(fn). Scripts are loaded from the Actions list (New action > Load ReaScript).',
    actions: () => [
      tpl('New ReaScript…', 'Lua', { ask: 'Script name', def: 'list_items', clean: slug, file: (n) => n + '.lua', body: () => REAPER_LUA }),
      doc('ReaScript API', 'https://www.reaper.fm/sdk/reascript/reascripthelp.html'),
    ],
  };

  const ableton = {
    id: 'ableton', name: 'Ableton Live', group: 'Music and audio', blurb: 'Max for Live JavaScript and control surface scripts',
    detect: async (names) => any(names, /\.(als|amxd)$/i),
    context: () => 'This project is for Ableton Live scripting.\nTwo kinds: (1) Max for Live devices, where JavaScript in a [js] object uses the Live API (new LiveAPI("live_set tracks 0"), .get(), .set(), .call()) with paths like live_set, live_set tracks N clip_slots M clip; (2) MIDI Remote Scripts (control surfaces) in Python, placed in the User Library "Remote Scripts" folder as a folder with __init__.py exposing create_instance(c_instance). The Remote Script framework is not officially documented, so say when you are unsure of a class or method name. .als and .amxd files are not hand-editable.',
    actions: () => [doc('Live Object Model', 'https://docs.cycling74.com/max8/vignettes/live_object_model')],
  };

  const AE_JSX = '(function () {\n    var comp = app.project.activeItem;\n    if (!(comp instanceof CompItem)) { alert("Select a composition first."); return; }\n\n    app.beginUndoGroup("My script");\n    for (var i = 0; i < comp.selectedLayers.length; i++) {\n        var layer = comp.selectedLayers[i];\n        layer.property("Opacity").setValue(50);\n    }\n    app.endUndoGroup();\n})();\n';
  const aftereffects = {
    id: 'aftereffects', name: 'After Effects', group: '3D and video', blurb: 'ExtendScript (.jsx) and expressions',
    detect: async (names) => any(names, /\.aep$/i),
    context: () => 'This project holds Adobe After Effects scripts (ExtendScript, .jsx) and expressions.\nRules: ExtendScript is old JavaScript (ES3): use var, no let/const, no arrow functions, no Array.map/forEach. Collections such as comp.layers are 1-indexed. Wrap changes in app.beginUndoGroup(name) / app.endUndoGroup(). Check app.project.activeItem instanceof CompItem before using it. Expressions are a separate, per-property language (modern JS engine): thisComp, thisLayer, time, wiggle(freq, amp), linear(t, a, b, x, y), valueAtTime. Say clearly which of the two a snippet is for.',
    actions: () => [
      tpl('New script (.jsx)…', 'ExtendScript', { ask: 'Script name', def: 'set_opacity', clean: slug, file: (n) => n + '.jsx', body: () => AE_JSX }),
      doc('After Effects scripting guide', 'https://ae-scripting.docsforadobe.dev/'),
    ],
  };

  const photoshop = {
    id: 'photoshop', name: 'Photoshop', group: '3D and video', blurb: 'UXP plugins and ExtendScript',
    detect: async (names, api) => names.includes('manifest.json') && /"host"/.test(await api.readRel('manifest.json')) && /"PS"|photoshop/i.test(await api.readRel('manifest.json')),
    context: () => 'This project is for Adobe Photoshop automation.\nTwo kinds: UXP plugins (modern JavaScript, manifest.json, require("photoshop").app, and document changes must run inside require("photoshop").core.executeAsModal(async () => { ... }); low-level edits use action.batchPlay) and legacy ExtendScript .jsx (ES3 JavaScript: var only, app.activeDocument, units via app.preferences.rulerUnits). Say which one a snippet is for.',
    actions: () => [doc('Photoshop UXP API', 'https://developer.adobe.com/photoshop/uxp/2022/ps_reference/')],
  };

  const RESOLVE_PY = 'import DaVinciResolveScript as dvr\n\nresolve = dvr.scriptapp("Resolve")\nproject = resolve.GetProjectManager().GetCurrentProject()\ntimeline = project.GetCurrentTimeline()\n\nprint("Project:", project.GetName())\nif timeline:\n    print("Timeline:", timeline.GetName(), "video tracks:", timeline.GetTrackCount("video"))\n    for item in timeline.GetItemListInTrack("video", 1) or []:\n        print(" ", item.GetName(), item.GetStart(), item.GetEnd())\n';
  const resolve = {
    id: 'resolve', name: 'DaVinci Resolve', group: '3D and video', blurb: 'Python and Lua scripting, Fusion',
    detect: async (names) => any(names, /\.(drp|drt|setting)$/i),
    context: () => 'This project holds DaVinci Resolve scripts (Python or Lua).\nRules: start from resolve = DaVinciResolveScript.scriptapp("Resolve"), then GetProjectManager().GetCurrentProject(), GetMediaPool(), GetCurrentTimeline(). Method names are PascalCase and return None on failure, so check results. Track and item indexes start at 1. External scripting needs Resolve Studio or scripts run from Workspace > Scripts; Resolve must be running. Fusion comps are reached with resolve.Fusion() and use tool:SetInput / comp:AddTool.',
    actions: () => [tpl('New Resolve script…', 'Python', { ask: 'Script name', def: 'list_timeline', clean: slug, file: (n) => n + '.py', body: () => RESOLVE_PY })],
  };

  const houdini = {
    id: 'houdini', name: 'Houdini', group: '3D and video', blurb: 'Python (hou) and VEX',
    exts: { '.vfl': 'cpp', '.vex': 'cpp' },
    detect: async (names) => any(names, /\.hip(lc|nc)?$/i),
    context: () => 'This project is for SideFX Houdini: Python (the hou module) and VEX.\nPython: hou.node("/obj/geo1"), node.parm("tx").set(1), node.createNode("box"), node.geometry() (read-only outside a Python SOP). VEX runs per element in wrangles: attributes are @P, @N, @Cd, typed as v@, f@, i@, s@; use chf("name") / chi("name") for parameters, addpoint, setpointattrib, nearpoints, pcfind. Keep VEX and Python snippets clearly separate and say which node type a snippet belongs in.',
    actions: () => [doc('Houdini Python (hou)', 'https://www.sidefx.com/docs/houdini/hom/hou/index.html'), doc('VEX functions', 'https://www.sidefx.com/docs/houdini/vex/functions/index.html')],
  };

  const MAYA_PY = 'import maya.cmds as cmds\n\n\ndef main():\n    selection = cmds.ls(selection=True, long=True) or []\n    if not selection:\n        cmds.warning("Select something first.")\n        return\n    cmds.undoInfo(openChunk=True)\n    try:\n        for node in selection:\n            cmds.setAttr(node + ".translateY", cmds.getAttr(node + ".translateY") + 1)\n    finally:\n        cmds.undoInfo(closeChunk=True)\n\n\nmain()\n';
  const maya = {
    id: 'maya', name: 'Maya', group: '3D and video', blurb: 'Python (maya.cmds) and MEL',
    detect: async (names) => any(names, /\.(ma|mb|mel)$/i),
    context: () => 'This project holds Autodesk Maya scripts in Python (maya.cmds, or maya.api.OpenMaya for speed) and MEL.\nRules: cmds.ls / cmds.listRelatives can return None, so use "or []". Use long names (long=True) to avoid clashes. Group edits in cmds.undoInfo(openChunk=True) / closeChunk in a try/finally. Recent Maya versions run Python 3. UI is built with cmds.window or PySide. Say whether a snippet is Python or MEL.',
    actions: () => [
      tpl('New Maya script…', 'maya.cmds', { ask: 'Script name', def: 'move_up', clean: slug, file: (n) => n + '.py', body: () => MAYA_PY }),
      doc('Maya commands (Python)', 'https://help.autodesk.com/view/MAYAUL/2025/ENU/index.html?contextId=COMMANDSPYTHON-INDEX'),
    ],
  };

  const cinema4d = {
    id: 'cinema4d', name: 'Cinema 4D', group: '3D and video', blurb: 'Python (c4d)',
    detect: async (names) => any(names, /\.c4d$/i),
    context: () => 'This project holds Maxon Cinema 4D Python scripts (the c4d module).\nRules: in Script Manager scripts, doc and op are predefined (active document and object). Create objects with c4d.BaseObject(c4d.Ocube), insert with doc.InsertObject(obj), wrap changes in doc.StartUndo() / doc.AddUndo(c4d.UNDOTYPE_NEWOBJ, obj) / doc.EndUndo(), then call c4d.EventAdd(). Parameters use IDs such as obj[c4d.PRIM_CUBE_LEN]. Say when you are unsure of a symbol name.',
    actions: () => [doc('Cinema 4D Python SDK', 'https://developers.maxon.net/docs/py/')],
  };

  const OBS_LUA = 'obs = obslua\n\nlocal source_name = ""\n\nfunction script_description()\n    return "Describe what this script does."\nend\n\nfunction script_properties()\n    local props = obs.obs_properties_create()\n    obs.obs_properties_add_text(props, "source", "Source name", obs.OBS_TEXT_DEFAULT)\n    return props\nend\n\nfunction script_update(settings)\n    source_name = obs.obs_data_get_string(settings, "source")\nend\n\nfunction script_load(settings)\n    obs.script_log(obs.LOG_INFO, "script loaded")\nend\n';
  const obs = {
    id: 'obs', name: 'OBS Studio', group: '3D and video', blurb: 'Lua and Python scripts',
    detect: async () => false,
    context: () => 'This project holds OBS Studio scripts (Lua via obslua, or Python via obspython), loaded from Tools > Scripts.\nRules: scripts define script_description, script_properties, script_update(settings), script_load, script_unload and optionally script_tick(seconds). Anything obtained with a get/create call (obs_get_source_by_name, obs_source_get_settings, obs_data_create) must be released with the matching release call or OBS leaks memory. Use obs.timer_add / timer_remove for timers.',
    actions: () => [
      tpl('New OBS Lua script…', 'obslua', { ask: 'Script name', def: 'my_script', clean: slug, file: (n) => n + '.lua', body: () => OBS_LUA }),
      doc('OBS scripting', 'https://docs.obsproject.com/scripting'),
    ],
  };

  const arduino = {
    id: 'arduino', name: 'Arduino', group: 'Other', blurb: 'Sketches (.ino) in C++',
    exts: { '.ino': 'cpp' },
    detect: async (names) => any(names, /\.ino$/i),
    context: () => 'This is an Arduino sketch project (C++ with setup() and loop()).\nRules: memory is tiny on AVR boards: avoid String concatenation and dynamic allocation, wrap constant text in F(""), prefer fixed-size buffers. Do not block with long delay() calls; time with millis(). Interrupt handlers must be short and shared variables volatile. Always say which board and pins an answer assumes.',
    actions: (ctx) => [
      tpl('New sketch…', 'setup() and loop()', { ask: 'Sketch name', def: 'Blink', file: (n) => J(n, n + '.ino'), body: () => 'const int LED = LED_BUILTIN;\nunsigned long last = 0;\nbool on = false;\n\nvoid setup() {\n  pinMode(LED, OUTPUT);\n  Serial.begin(115200);\n}\n\nvoid loop() {\n  if (millis() - last >= 500) {\n    last = millis();\n    on = !on;\n    digitalWrite(LED, on ? HIGH : LOW);\n  }\n}\n' }),
      { title: 'Compile for Arduino Uno', sub: 'arduino-cli compile (needs arduino-cli)', cmd: 'arduino-cli compile --fqbn arduino:avr:uno .' },
    ],
  };

  const discord = {
    id: 'discord', name: 'Discord bot', group: 'Other', blurb: 'discord.js or discord.py',
    detect: async (names, api) => (names.includes('package.json') && /"discord\.js"/.test(await api.readRel('package.json'))) || (names.includes('requirements.txt') && /discord(\.py)?/i.test(await api.readRel('requirements.txt'))),
    context: () => 'This is a Discord bot project (discord.js v14 in Node.js, or discord.py 2.x in Python; check which is installed).\nRules: read the token from an environment variable, never from source. Request only the gateway intents the bot needs. Prefer slash commands (interactions) and reply within 3 seconds or defer first. Handle rate limits by letting the library queue requests.',
    actions: () => [
      tpl('New bot file (discord.js)…', 'Replies to /ping', { ask: 'File name', def: 'bot', clean: slug, file: (n) => n + '.js', body: () => "const { Client, GatewayIntentBits, Events } = require('discord.js');\n\nconst client = new Client({ intents: [GatewayIntentBits.Guilds] });\n\nclient.once(Events.ClientReady, (c) => console.log(`Ready as ${c.user.tag}`));\n\nclient.on(Events.InteractionCreate, async (interaction) => {\n  if (!interaction.isChatInputCommand()) return;\n  if (interaction.commandName === 'ping') await interaction.reply('Pong');\n});\n\nclient.login(process.env.DISCORD_TOKEN);\n" }),
      doc('discord.js guide', 'https://discordjs.guide/'),
    ],
  };

  const general = {
    id: 'general', name: 'General', group: 'Code', blurb: 'No extra project background',
    detect: async () => false, context: () => '', actions: () => [],
  };

  // Order matters for auto-detection: the most specific kinds come first.
  window.PRESETS = [unreal, blender, flstudio, unity, godot, roblox, minecraft, discord, reaper, ableton, aftereffects, photoshop, resolve, houdini, maya, cinema4d, obs, arduino, web, python, general];
})();
