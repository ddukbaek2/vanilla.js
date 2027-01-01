//==============================================================================
// 자바스크립트 내장 클래스 목록.
//==============================================================================
export const System = globalThis;
// System.Math
// System.Object
// HTMLCanvasElement
// CanvasRenderingContext2D
// HTMLImageElement


//==============================================================================
// 기반 목록.
//==============================================================================
export * as Wait from "./src/base/wait.js";
export * as Math from "./src/base/math.js";
export * as Reflection from "./src/base/reflection.js";
export { Object } from "./src/base/object.js";
export { Color } from "./src/base/color.js";
export { Colors } from "./src/base/colors.js";
export { LinearGradient } from "./src/base/lineargradient.js";
export { Vector2 } from "./src/base/vector2.js";
export { Vector3 } from "./src/base/vector3.js";
export { Matrix4 } from "./src/base/matrix4.js";
export { TransformMatrix } from "./src/base/transformmatrix.js";
export { Quaternion } from "./src/base/quaternion.js";
export { Pivot } from "./src/base/pivot.js";
export { Rect } from "./src/base/rect.js";
export { OBB } from "./src/base/obb.js";
export { Platform, PlatformType, BrowserType } from "./src/base/platform.js";
export { Identifier, Enum } from "./src/base/identifier.js";
export { Version } from "./src/base/version.js";
export { Node } from "./src/base/node.js";


//==============================================================================
// 코어 목록.
//==============================================================================
export { EngineConfiguration, Engine } from "./src/core/engine.js";
export { ModalDialogKind, ModalDialogResult, ModalDialogHandle } from "./src/core/modaldialog.js";
export { PlatformService, PlatformServiceError, PlatformServiceErrorKind, PlatformSignInMode, PlatformUser } from "./src/core/platformservice.js";
export { Asset, AssetType } from "./src/core/asset.js";
export { TimeManager } from "./src/core/timemanager.js";
export { ViewScaleMode, ViewManager } from "./src/core/viewmanager.js";
export { InputManager, KeyCode } from "./src/core/inputmanager.js";
export { PointerCursor } from "./src/core/pointercursor.js";
export { TouchRaycaster } from "./src/core/touchraycaster.js";
export { TouchRecognizer } from "./src/ui/touchrecognizer.js";
export { Graphic } from "./src/core/graphic.js";
export { GeometryKey } from "./src/core/graphic.js";
export { ColorSpace } from "./src/core/graphic/colorspace.js";
export { QualityLevel, QualityItem, ShadowFilter, AmbientOcclusionMethod, FrontHairShadowPath, ScreenMsaaPath, ScreenMsaaResolvePath, QualitySettings } from "./src/core/qualitysettings.js";
export { Scene } from "./src/core/scene.js";
export { GameScene, ScreenFadeHold } from "./src/game/gamescene.js";
export { ComponentNode } from "./src/core/node/componentnode.js";
export { TransformNode } from "./src/core/node/transformnode.js";
export { WorldNode } from "./src/core/node/worldnode.js";
// export { AnchoredWorldNode } from "./src/core/node/anchoredworldmnode.js";
export { UINode } from "./src/ui/uinode.js";
export { Tween } from "./src/core/tween.js";
export { Component } from "./src/core/component.js";
export { Frame } from "./src/core/frame.js";
export { Animation } from "./src/core/animation.js";


//==============================================================================
// 기본 컴포넌트 목록.
//==============================================================================
export { Paint } from "./src/core/component/paint.js";
export { Outline } from "./src/core/component/outline.js";
export { BoxShadow } from "./src/core/component/boxshadow.js";
export { BackdropBlur } from "./src/core/component/backdropblur.js";
export { SoftShade, SoftShadeShape } from "./src/core/component/softshade.js";
export { ShadowText } from "./src/core/component/shadowtext.js";
export { ShadowImage } from "./src/core/component/shadowimage.js";
export { Sprite, SpriteDrawMode, SpriteBlendMode } from "./src/core/component/sprite.js";
export { Text, TextAlign, TextBaseline } from "./src/core/component/text.js";
export { RichText } from "./src/core/component/richtext.js";
export { Mask } from "./src/core/component/mask.js";


//==============================================================================
// UI/컴포넌트 목록.
//==============================================================================
export { UIScene } from "./src/ui/uiscene.js";
export { UIView, isViewPositionInsideNode } from "./src/ui/uiview.js";
export { UIImageView } from "./src/ui/uiimageview.js";
export { UILabel } from "./src/ui/uilabel.js";
export { UIControl } from "./src/ui/uicontrol.js";
export { UIButton, ButtonState } from "./src/ui/uibutton.js";
export { UIToggleButton } from "./src/ui/uitogglebutton.js";
export { UIScrollView, ScrollMode } from "./src/ui/uiscrollview.js";
export { UIProgressView, ProgressDirection } from "./src/ui/uiprogressview.js";
export { UIProgressRing } from "./src/ui/uiprogressring.js";
export { UIHitArea } from "./src/ui/uihitarea.js";
export { ButtonMotion, ButtonMotionStyle, attachButtonMotion, setButtonMotionArea, shakeButton } from "./src/ui/buttonmotion.js";
export { UIScrollBar, ScrollBarAxis } from "./src/ui/uiscrollbar.js";
export { UIInputField } from "./src/ui/uiinputfield.js";
export { LayoutStrength } from "./src/ui/autolayout/layoutstrength.js";
export { LayoutPriority } from "./src/ui/autolayout/layoutpriority.js";
export { LayoutConstraintAxis } from "./src/ui/autolayout/layoutconstraintaxis.js";
export { LayoutVariable } from "./src/ui/autolayout/layoutvariable.js";
export { LayoutTerm } from "./src/ui/autolayout/layoutterm.js";
export { LayoutExpression } from "./src/ui/autolayout/layoutexpression.js";
export { LayoutRelation } from "./src/ui/autolayout/layoutrelation.js";
export { LayoutConstraint } from "./src/ui/autolayout/layoutconstraint.js";
export { LayoutSolver } from "./src/ui/autolayout/layoutsolver.js";
export { UISlider } from "./src/ui/uislider.js";
export { UIDocument } from "./src/ui/uidocument.js";
export { UISnapScrollView } from "./src/ui/uisnapscrollview.js";


//==============================================================================
// 리소스 목록.
//==============================================================================
export { AnimationClip } from "./src/resource/animationclip.js";
export { AudioAsset, AudioLoadType, AUTOMATIC_STREAMING_BYTE_THRESHOLD } from "./src/resource/audioasset.js";
export { BlobAsset } from "./src/resource/blobasset.js";
export { FontAsset } from "./src/resource/fontasset.js";
export { ImageAsset } from "./src/resource/imageasset.js";
export { JsonAsset } from "./src/resource/jsonasset.js";
export { TextAsset } from "./src/resource/textasset.js";
export { VisualAsset } from "./src/resource/visualasset.js";
export { BunchAsset } from "./src/resource/bunchasset.js";


//==============================================================================
// 기타 기능 목록.
//==============================================================================
export { ImageScroller } from "./src/misc/imagescroller.js";
export { TouchParticle, TouchEffect } from "./src/misc/toucheffect.js";
export { VirtualPad } from "./src/misc/virtualpad.js";
export { NodeLayout } from "./src/misc/nodelayout.js";
export { Visual } from "./src/misc/visual.js";


//==============================================================================
// 컬렉션 목록. (src/base/collection, 러스트 판에서는 표준 Vec, HashMap 같은 것이 맡는다)
//==============================================================================
export { Set } from "./src/base/collection/set.js";


//==============================================================================
// 애니메이션 목록. (src/animation)
//==============================================================================
export { Animator, AnimationState, AnimationTransition, AnimationConditionMode } from "./src/animation/animator.js";
export { Action } from "./src/animation/action.js";


//==============================================================================
// 셰이더와 풀스크린 패스 목록. (src/core)
//==============================================================================
export { ShaderProgram } from "./src/core/graphic/shaderprogram.js";
export { ShaderWarmer } from "./src/core/graphic/shaderwarmer.js";
export { FullscreenPass } from "./src/core/fullscreenpass.js";


//==============================================================================
// 3D 그래픽스 목록. (src/graphics3d, 툰 3D 는 src/graphics3d/toon)
//==============================================================================
export { RenderTarget } from "./src/graphics3d/rendertarget.js";
export { RenderTargetImage } from "./src/core/graphic/rendertargetimage.js";
export { CompressedTexture, CompressedTextureFormat } from "./src/core/graphic/compressedtexture.js";
export { CompressedImage } from "./src/core/graphic/compressedimage.js";
export { BloomEffect } from "./src/graphics3d/bloomeffect.js";
export { SkinnedModel, MORPH_TARGET_MAXIMUM } from "./src/graphics3d/skinnedmodel.js";
export { SkinnedModelAsset } from "./src/graphics3d/skinnedmodelasset.js";
export { SkinnedModelRenderer, MORPH_GLSL } from "./src/graphics3d/skinnedmodelrenderer.js";
export { JOINT_BLOCK_GLSL, JOINT_BLOCK_MAXIMUM } from "./src/graphics3d/jointblock.js";
export { MeshBuilder, VERTEX_FLOAT_COUNT, SKIN_FLOAT_COUNT, readColorValues, createPartMatrix, createBoxGeometry, createRoundedBoxGeometry, createCylinderGeometry, createSphereGeometry, createLatheGeometry, createCapsuleGeometry, createTorusGeometry, createOctahedronGeometry, createFacetedChunkGeometry, createWedgeGeometry, createPrismGeometry, createPyramidGeometry, createStairsGeometry, createDoorwayGeometry, blendSphereNormals } from "./src/graphics3d/toon/meshbuilder.js";
export { readGlbArrays, readGlbImages, decodeGlbImage, readGlbNodeArrays, readGlbNodeInfos, readAnimationSwing, writeSkinPose, adjustBones, BoneModifyMode, ToonVertexColorUsage, ToonVertexColorChannel } from "./src/graphics3d/toon/glbmeshreader.js";
export { Renderer3D, InstanceLayout3D, InstanceLayout3D as ToonInstanceLayout, ATTRIBUTE_LOCATIONS_3D, TOON_MAXIMUM_INSTANCE_ATTRIBUTES, TOON_FIRST_INSTANCE_ATTRIBUTE_LOCATION, TOON_INSTANCE_MATRIX_NAME, TOON_INSTANCE_TINT_NAME, TOON_INSTANCE_LINE_ID_NAME, TOON_INSTANCE_LINE_ID_LOCATION, extractFrustumPlanes, readFrameCamera, readMatrixDeterminant, readViewRotation, readCameraRoll, readOutlineVertexData, readUvData } from "./src/graphics3d/renderer3d.js";
export { ToonRenderer, ToonProgramPrewarm, readInstanceBufferSphere, writeInstanceBufferSphere, isSphereInFrustum, TOON_MAXIMUM_JOINTS, TOON_MAXIMUM_MORPH_TARGETS, TOON_ATTRIBUTE_LOCATIONS, TOON_INSTANCE_FLOAT_COUNT } from "./src/graphics3d/toon/toonrenderer.js";
export { PostProcessStack, ToneMapping, PostProcessStack as ToonPostProcess, ToneMapping as ToonToneMapping, readCubeColorLookup, readStripColorLookup } from "./src/graphics3d/postprocessstack.js";
export { HumanSkinRenderer, SKIN_SHADING_SKIN, SKIN_SHADING_EYE, SKIN_SHADING_HAIR, SKIN_SHADING_OCCLUSION, SKIN_SHADING_FLUID, SKIN_SHADING_FACIALHAIR, SKIN_TEXTURE_UNIT_DETAILHEIGHT, SKIN_TEXTURE_UNIT_MICRO, SKIN_TEXTURE_UNIT_MASKATLAS, SKIN_TEXTURE_UNIT_LAYERNORMAL, SKIN_TEXTURE_UNIT_LAYERCOLOR, SKIN_TEXTURE_UNIT_AUXILIARY, WRINKLE_CHANNEL_COUNT } from "./src/graphics3d/humanskinrenderer.js";
export { AmbientOcclusionEffect } from "./src/graphics3d/ambientocclusioneffect.js";
export { SubsurfaceScatteringEffect } from "./src/graphics3d/subsurfacescatteringeffect.js";
export { LitMaterial, LitMaterial as Material } from "./src/graphics3d/litmaterial.js";
export { LegacyLitMaterial } from "./src/graphics3d/legacylitmaterial.js";
export { SkinMaterial } from "./src/graphics3d/skinmaterial.js";
export { UnlitMaterial } from "./src/graphics3d/unlitmaterial.js";
export { MaterialBase, CullMode, IndirectSource } from "./src/graphics3d/materialbase.js";
export { CompareFunction, StencilOperation, StencilState } from "./src/graphics3d/stencilstate.js";
export { TextureStreaming } from "./src/graphics3d/texturestreaming.js";
export { Shader, ShaderLibrary, ShaderPass, IndirectMode, SHADER_MAXIMUM_SAMPLERS } from "./src/graphics3d/shader.js";
export { ShaderProgramCache, ShaderProgramPrewarm, ShaderProgramPrewarmGroup, SHADER_PREWARM_FINISH_PER_STEP, SHADER_PREWARM_TIME_BUDGET } from "./src/graphics3d/shaderprogramcache.js";
export { LightEnvironment, LightBakeMode, LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS, LIGHT_ENVIRONMENT_MAXIMUM_SCENE_POINT_LIGHTS } from "./src/graphics3d/lightenvironment.js";
export { HdrImage } from "./src/graphics3d/hdrimage.js";
export { SphericalHarmonics, SPHERICAL_HARMONICS_COEFFICIENT_COUNT } from "./src/graphics3d/sphericalharmonics.js";
export { ProceduralSky } from "./src/graphics3d/proceduralsky.js";
export { EnvironmentMap, EnvironmentSource } from "./src/graphics3d/environmentmap.js";
export { LightProbeGroup } from "./src/graphics3d/lightprobegroup.js";
export { Lightmap, LightmapBake } from "./src/graphics3d/lightmap.js";
export { LightBakeScene } from "./src/graphics3d/lightbakescene.js";
export { ProbeCaptureView } from "./src/graphics3d/probecapture.js";
export { ReflectionProbe, ReflectionProbeGroup, ReflectionProbeRefresh } from "./src/graphics3d/reflectionprobe.js";
export { ShadowMap, ShadowAtlas, ShadowUpdateMode, SHADOW_ATLAS_MAXIMUM_LIGHTS, DEFAULT_SHADOW_LIGHT_ANGULAR_RADIUS, SHADOW_PCSS_GLSL, readShadowFilterRadius, readShadowFilterSettings, createShadowDepthSampler } from "./src/graphics3d/shadowmap.js";


//==============================================================================
// 폐기 예정 목록. (다음 판에서 빠진다)
//==============================================================================


//==============================================================================
// 실험 기능 목록. (src/experimental, 0.4.0 뒤 기능의 초안이라 API 가 바뀔 수 있다)
// - 진입점과 묶음(build/vanilla.js, vanilla.min.js, 웹 도구 html)에는 넣지 않는다. 초안을 쓰는 쪽이 src/experimental/experimental.js 를 직접 불러온다.
//   (import * as Experimental from "./src/experimental/experimental.js", 초안이 src 의 엔진 모듈을 불러오므로 엔진도 묶음이 아닌 이 import.js 로 불러야 클래스가 하나다)
//==============================================================================


// 이번 확장에서 추가 / 공개된 모듈. (게임 프로젝트들에서 반복 구현되던 범용 기능)
export { SeededRandom } from "./src/base/seededrandom.js";
export { Cooldown, RepeatTimer } from "./src/base/timer.js";
export { ObjectPool } from "./src/base/objectpool.js";
export { FiniteStateMachine } from "./src/base/fsm.js";
export * as Format from "./src/base/format.js";
export { LocalStorage } from "./src/misc/localstorage.js";
export { PersistedStore } from "./src/misc/persistedstore.js";
export { SaveGameManager, SaveGameError, SaveSlotInfo, SaveSlotOptions, calculateCrc32 } from "./src/misc/savegamemanager.js";
export { SaveStorage, LocalSaveStorage, MemorySaveStorage, SaveCloudProvider } from "./src/misc/savestorage.js";
export { Localization } from "./src/misc/localization.js";
export { PathFinder } from "./src/misc/pathfinder.js";
export { Grid } from "./src/misc/grid.js";
export { Collision2D } from "./src/misc/collision2d.js";
export { Steering2D } from "./src/misc/steering2d.js";
export { PointerGesture } from "./src/misc/pointergesture.js";
export { FrameProbe } from "./src/misc/frameprobe.js";
export { CameraGestures } from "./src/misc/cameragestures.js";
export * as LanguagePack from "./src/misc/languagepack.js";
export * as UIFont from "./src/misc/uifont.js";
export { FocusNavigator } from "./src/misc/focusnavigator.js";
export { Shaker } from "./src/misc/shaker.js";
export { Camera2D } from "./src/misc/camera2d.js";
export { Typewriter } from "./src/misc/typewriter.js";
export { DialogueRunner, DialogueScriptParser } from "./src/misc/dialogue.js";
export { SpriteAnimator } from "./src/misc/spriteanimator.js";
export { PlatformerBody } from "./src/misc/platformerbody.js";
export { FloatingText } from "./src/misc/floatingtext.js";
export { BeepPlayer } from "./src/misc/beepplayer.js";
export { SoundEffectPool } from "./src/core/soundeffectpool.js";
export { SoundSystem, setSoundSystem, readSoundSystem } from "./src/core/soundsystem.js";
export { GamepadManager, GamepadButtonCode, GamepadAnalogStickCode, GamepadTriggerCode } from "./src/core/gamepadmanager.js";
export { AudioPlayer } from "./src/core/audioplayer.js";
export { AudioBus } from "./src/core/audiobus.js";
export { PopupMotion, PopupMotionState } from "./src/ui/popupmotion.js";
export { ParticleSystem, ParticleEmitterShape, ParticleRenderShape } from "./src/effect/particlesystem.js";
export { TrailRenderer } from "./src/effect/trailrenderer.js";
export { ShaderSprite, ShaderSpriteEffect } from "./src/effect/shadersprite.js";
export { ScreenEffect, ScreenEffectType, SCREEN_EFFECT_PARAMETER_NAMES } from "./src/effect/screeneffect.js";
export { Timeline, TIMELINE_EASING_NAMES, TIMELINE_PROPERTY_DEFINITIONS, TIMELINE_NODE_DEFAULTS, resolveTimelineEasing, createBezierEasing, parseTimelineColor, composeTimelineColor } from "./src/animation/timeline.js";
export { UIListView } from "./src/ui/uilistview.js";
export { UILineChart, UIBarChart } from "./src/ui/uichart.js";
export { UIDropdown } from "./src/ui/uidropdown.js";
export { UIContextMenu } from "./src/ui/uicontextmenu.js";
export { UIDraggable } from "./src/ui/uidraggable.js";
export { UISpinner } from "./src/ui/uispinner.js";
export { UIToast } from "./src/ui/uitoast.js";
export { ToastMotion, attachToastMotion, readToastSeconds } from "./src/ui/toastmotion.js";
export { UIDialog } from "./src/ui/uidialog.js";
export { MouseButton, TouchPhase, TouchPoint, InputDevice } from "./src/core/inputmanager.js";
export { InputActions } from "./src/core/inputactions.js";
export { GamepadKind, readGamepadKind } from "./src/core/gamepadmanager.js";
export { Camera3D } from "./src/graphics3d/camera3d.js";
export { LodGroup, LodFadeMode } from "./src/graphics3d/lodgroup.js";
export { TerrainData, TERRAIN_MAXIMUM_LAYERS, TERRAIN_MAXIMUM_RESOLUTION } from "./src/graphics3d/terraindata.js";
export { FoliageData, FOLIAGE_MAXIMUM_LEVELS, FOLIAGE_MAXIMUM_TYPES } from "./src/graphics3d/foliagedata.js";
export { Foliage3D } from "./src/graphics3d/foliage3d.js";
export { createGrassTuftArrays, createCrossPlaneArrays } from "./src/graphics3d/foliagegeometry.js";
export { Terrain3D } from "./src/graphics3d/terrain3d.js";
export { TerrainLayerSet } from "./src/graphics3d/terrainlayerset.js";
export { TerrainMaterial, TerrainToonMaterial } from "./src/graphics3d/terrainmaterial.js";
export { AABB2D } from "./src/base/aabb2d.js";
export { DynamicTree2D } from "./src/base/dynamictree2d.js";
export { PhysicsMath2D, Rotation2D } from "./src/base/physicsmath2d.js";
export { ShapeType2D, Circle2D, Capsule2D, Segment2D, Polygon2D, PHYSICS2D_MAXIMUM_POLYGON_VERTICES } from "./src/physics2d/geometry2d.js";
export { BodyId2D, ShapeId2D, JointId2D } from "./src/physics2d/physicsid2d.js";
export { BodyType2D, MotionLock2D, BodyDefinition2D, Body2D } from "./src/physics2d/body2d.js";
export { CollisionFilter2D, QueryFilter2D, ShapeDefinition2D, ChainDefinition2D, Shape2D } from "./src/physics2d/shape2d.js";
export { JointType2D, DistanceJointDefinition2D, HingeJointDefinition2D, SliderJointDefinition2D, WeldJointDefinition2D, WheelJointDefinition2D, MotorJointDefinition2D, MouseJointDefinition2D, Joint2D } from "./src/physics2d/joint2d.js";
export { WorldDefinition2D, ContactEvent2D, ContactHitEvent2D, SensorEvent2D, RayResult2D, ShapeCastResult2D, ClosestPointResult2D, PhysicsWorld2D } from "./src/physics2d/physicsworld2d.js";
export { PhysicsDebugDraw2D } from "./src/physics2d/physicsdebugdraw2d.js";
export { RigidBody2D } from "./src/physics2d/rigidbody2d.js";
export { CharacterCollision2D, CharacterHit2D, CharacterController2D } from "./src/physics2d/charactercontroller2d.js";
export { AABB3D } from "./src/base/aabb3d.js";
export { DynamicTree3D } from "./src/base/dynamictree3d.js";
export { PhysicsMath3D, InertiaTensor3D } from "./src/physics3d/physicsmath3d.js";
export { ShapeType3D, Sphere3D, Capsule3D, Box3D, ConvexHull3D, TriangleMesh3D, HeightField3D, PHYSICS3D_MAXIMUM_HULL_VERTICES } from "./src/physics3d/geometry3d.js";
export { BodyId3D, ShapeId3D, JointId3D } from "./src/physics3d/physicsid3d.js";
export { BodyType3D, MotionLock3D, BodyDefinition3D, Body3D } from "./src/physics3d/body3d.js";
export { CollisionFilter3D, QueryFilter3D, ShapeDefinition3D, Shape3D } from "./src/physics3d/shape3d.js";
export { JointType3D, DistanceJointDefinition3D, BallJointDefinition3D, HingeJointDefinition3D, SliderJointDefinition3D, WeldJointDefinition3D, WheelJointDefinition3D, MotorJointDefinition3D, MouseJointDefinition3D, Joint3D } from "./src/physics3d/joint3d.js";
export { WorldDefinition3D, ContactEvent3D, ContactHitEvent3D, SensorEvent3D, RayResult3D, ShapeCastResult3D, ClosestPointResult3D, PhysicsWorld3D } from "./src/physics3d/physicsworld3d.js";
export { PhysicsDebugLine3D, PhysicsDebugContact3D, PhysicsDebugDraw3D } from "./src/physics3d/physicsdebugdraw3d.js";
export { CharacterCollision3D, CharacterHit3D, CharacterController3D } from "./src/physics3d/charactercontroller3d.js";
export { NAVIGATION3D_MAXIMUM_AREAS, NavigationArea3D, NavigationMeshSettings3D } from "./src/navigation3d/navigationsettings3d.js";
export { NavigationMeshSource3D } from "./src/navigation3d/navigationmeshsource3d.js";
export { NavigationQueryFilter3D, NavigationPoint3D, NavigationPathStatus3D, NavigationPathPoint3D, NavigationPath3D, NavigationRaycastResult3D, NavigationEdgeResult3D } from "./src/navigation3d/navigationquery3d.js";
export { NavigationLinkDefinition3D, NavigationMesh3D, NavigationMeshBuilder3D } from "./src/navigation3d/navigationmesh3d.js";
export { NavigationAgentState3D, NavigationAgentDefinition3D, NavigationAgent3D, NavigationCrowd3D } from "./src/navigation3d/navigationcrowd3d.js";
export { NavigationDebugDraw3D } from "./src/navigation3d/navigationdebugdraw3d.js";
export { ScenePhysics3D } from "./src/scenecollision3d/scenephysics3d.js";
export { SceneNavigation3D } from "./src/scenecollision3d/scenenavigation3d.js";
export { CameraShake, createOffsetViewMatrix } from "./src/graphics3d/camerashake.js";
export { DrawQueue3D, DrawItem3D, DrawStage3D, DrawQueue3D as ToonDrawQueue, DrawItem3D as ToonDrawItem, DrawStage3D as ToonDrawStage } from "./src/graphics3d/drawqueue3d.js";
export { ToonView3D } from "./src/graphics3d/toon/toonview3d.js";
export { Scene3D, SceneObject3D } from "./src/graphics3d/scene3d.js";
export { SceneSection3D } from "./src/graphics3d/scene3ddocument.js";
export { SceneError3D } from "./src/graphics3d/sceneerror3d.js";
export { GraphicsQualityGovernor, GraphicsQuality } from "./src/misc/graphicsqualitygovernor.js";
export { FixedStepper } from "./src/misc/fixedstepper.js";
export { AssetLoader } from "./src/resource/assetloader.js";
export { LoadingProgress } from "./src/misc/loadingprogress.js";
export { BuildInfo } from "./src/misc/buildinfo.js";
export { ScreenOutline, OutlineWidthUnit, SCREEN_OUTLINE_MAXIMUM_LINE_ID, ScreenOutline as ToonScreenOutline, OutlineWidthUnit as ToonOutlineWidthUnit, SCREEN_OUTLINE_MAXIMUM_LINE_ID as TOON_SCREEN_OUTLINE_MAXIMUM_LINE_ID, readJumpFloodSteps } from "./src/graphics3d/screenoutline.js";
export { ToonVfx, ToonVfxSlot, ToonVfxLook, ToonVfxShape, ToonVfxDecalMode, TOON_VFX_MAXIMUM_RAMPS, TOON_VFX_DEFAULT_PARTICLE_CAPACITY } from "./src/graphics3d/toon/toonvfx.js";
export { UIScale } from "./src/ui/uiscale.js";
export { UIWindow } from "./src/ui/uiwindow.js";
export { UIWindowLayer } from "./src/ui/uiwindowlayer.js";
export { UIConfirmWindow } from "./src/ui/uiconfirmwindow.js";

// 글자, 노드, 그리기 갈래. (출시 게임들이 따로 만들어 쓰던 아틀라스 읽기)
export { SpriteAtlas } from "./src/resource/spriteatlas.js";

// 코어, 플랫폼, 기반 갈래. (러스트 판과 맞춘 페이지 이벤트)
export { PageEvent, WindowMode } from "./src/core/engine.js";
export { GraphicContextEvent, GraphicErrorKind } from "./src/core/engine.js";
export { GpuMemoryTracker, GpuMemoryKind } from "./src/core/graphic/gpumemorytracker.js";
export { FRAME_PROFILE_FRAME_COUNT, FRAME_PROFILE_ROOT_SCOPE_NAME } from "./src/core/graphic/frameprofiler.js";
// 효과 갈래. (아지랑이 컴포넌트)
export { HeatHazeEffect } from "./src/effect/heathazeeffect.js";
export { TweenProperty, applyTweenProperty } from "./src/core/tween.js";
export { Indicator } from "./src/misc/indicator.js";
export { ToastPhase } from "./src/ui/toastmotion.js";
// 글자, 글꼴 갈래. (글자 아틀라스, 글자 묶음과 낱말 나누기, 글의 첫 강한 방향)
export { DynamicFont, GlyphInfo } from "./src/misc/dynamicfont.js";
export { splitGraphemes, splitWords, countGraphemes, sliceGraphemes } from "./src/core/component/text.js";
export { detectTextDirection } from "./src/core/graphic.js";
export { TextRenderMode } from "./src/core/graphic.js";
// 입력 필드 문맥 메뉴 항목.
export { UIInputFieldMenuAction } from "./src/ui/uiinputfield.js";
export { MultiLevelBloomEffect } from "./src/graphics3d/multilevelbloomeffect.js";
// 글자, 그리기 갈래. (러스트 판에만 있던 Graphic 없이 글 재기)
export { measureTextWithoutGraphic } from "./src/core/graphic/textstringtexturecache.js";
// 툰 3D 확장 자리와 빛. (빛 묶음, 머티리얼 셰이더 조각, 인스턴스 꼴과 영구 버퍼, 섞는 방식, 그리기 단계, 평면 거울 행렬)
export { ToonLightSet, TOON_MAXIMUM_POINT_LIGHTS } from "./src/graphics3d/toon/toonlightset.js";
export { ToonLightResponse, TOON_MAXIMUM_BAND_STEPS, TOON_MAXIMUM_SPECULAR_RAMP_STEPS } from "./src/graphics3d/toon/toonlightresponse.js";
export { ToonMaterial, ToonBlendMode, ToonDissolveMode, ToonMatcapBlend, ToonShadeColorBlend, ToonOutlineBaseColorMode, ToonBufferUsage, ToonSunDirectionSpace, ToonSunDirectionBlend, ToonVertexDetailChannel } from "./src/graphics3d/toon/toonmaterial.js";
export { MtoonOutlineWidthMode } from "./src/graphics3d/toon/mtoonmaterial.js";
export { MtoonMaterialSet } from "./src/graphics3d/toon/mtoonmaterialset.js";
export { ToonProgramKind, TOON_MAXIMUM_MATERIAL_TEXTURES, TOON_MAXIMUM_SOLID_SAMPLERS, TOON_MORPH_GLSL, composeToonProgramSources, readToonSolidSamplerCount, createReflectionMatrix } from "./src/graphics3d/toon/toonrenderer.js";
export { AudioManager } from "./src/core/audiomanager.js";
export { DevTools } from "./src/misc/devtools.js";
export { Pane, PaneStyle, PaneTheme } from "./src/web/pane.js";
export { WebSocketClient } from "./src/web/websocketclient.js";
