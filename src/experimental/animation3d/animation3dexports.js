//==============================================================================
// 3D 뼈대 애니메이션 초안 내보내기 목록. (experimental.js 가 이 파일 하나를 다시 내보낸다)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 뼈대(Skeleton3D)와 자세(Pose3D, PoseMask3D), 클립(AnimationClip3D), 블렌드 트리(BlendTree3D), 층과 상태 기계와 뿌리 옮김(Animator3D),
//   IK(TwoBoneIk3D, LookAtIk3D, ChainIk3D), 스프링 본(SpringBoneSystem3D).
// - 한 프레임의 차례: animator.update → 게임이 뿌리 옮김을 물체에 더함 → IK 의 solve → springBoneSystem.update → pose.applyTo(skinnedModel) → 그리기.
//==============================================================================

/**
 * @example <caption>여우의 걷기를 틀어 모델에 걸기</caption>
 * import { SkinnedModel } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const response = await fetch("examples/ancientmountain/assets/fox.glb");
 * const arrayBuffer = await response.arrayBuffer();
 * const glbChunks = SkinnedModel.readGlbChunks(arrayBuffer);
 * const skinnedModel = SkinnedModel.createWithoutShaderProgram();
 * skinnedModel.interpretContent(glbChunks.json, glbChunks.binaryBuffer);
 * const skeleton = Experimental.Skeleton3D.createFromModel(skinnedModel);
 * const animator = new Experimental.Animator3D(skeleton);
 * animator.getLayer(0).addState(new Experimental.AnimationState3D("walk", Experimental.AnimationClip3D.createFromModel(skeleton, skinnedModel, "Walk")));
 * animator.update(1 / 60);
 * animator.getPose().applyTo(skinnedModel);
 * console.log(skinnedModel.getSkinList()[0].jointMatrixArray.length);
 */

export { POSE3D_JOINT_VALUE_COUNT, Skeleton3D } from "./skeleton3d.js";
export { PoseMask3D, Pose3D } from "./pose3d.js";
export { AnimationClipEvent3D, AnimationClip3D } from "./animationclip3d.js";
export { BlendTreeType3D, BlendTree3D } from "./blendtree3d.js";
export { AnimatorLayerBlendMode, AnimationState3D, AnimationTransition3D, AnimatorEvent3D, AnimatorLayer3D, Animator3D } from "./animator3d.js";
export { TwoBoneIk3D, LookAtIk3D, ChainIk3D } from "./ik3d.js";
export { SpringBoneSettings3D, SpringBoneCollider3D, SpringBoneChain3D, SpringBoneSystem3D } from "./springbone3d.js";
