import { defineObject, defineInterface, defineModifyInterfaceObjectAction, defineOntology } from '@osdk/maker';
import { fromMakerIr } from '../../src/osdk/model.mts';

export const editable = { id: 'ops.test.Editable', properties: { 'ops.test.name': 'string' } };
export const editMappings = {
  ProbeItem: { 'ops.test.name': 'label' },
  ProbeParent: { 'ops.test.name': 'extra' },
};

export async function renameIr() {
  return defineOntology('', () => {
    const interfaceType = defineInterface({ apiName: editable.id, displayName: 'Editable', properties: { name: { type: 'string' } } });
    const objectType = defineObject({
      apiName: 'ProbeItem', displayName: 'Item', pluralDisplayName: 'Items',
      primaryKeyPropertyApiName: 'itemId', titlePropertyApiName: 'label',
      properties: { itemId: { type: 'string' }, label: { type: 'string' } },
      implementsInterfaces: [{ implements: interfaceType, propertyMapping: [{ interfaceProperty: 'name', mapsTo: 'label' }] }],
    });
    defineObject({
      apiName: 'ProbeParent', displayName: 'Parent', pluralDisplayName: 'Parents',
      primaryKeyPropertyApiName: 'parentId', titlePropertyApiName: 'label',
      properties: { parentId: { type: 'string' }, label: { type: 'string' }, extra: { type: 'string' } },
      implementsInterfaces: [{ implements: interfaceType, propertyMapping: [{ interfaceProperty: 'name', mapsTo: 'extra' }] }],
    });
    defineModifyInterfaceObjectAction({ interfaceType, objectType, apiName: 'rename-item', useNonNamespacedParameters: true });
    defineModifyInterfaceObjectAction({ interfaceType, apiName: 'rename-component', useNonNamespacedParameters: true });
    defineModifyInterfaceObjectAction({
      interfaceType, apiName: 'rename-components', useNonNamespacedParameters: true,
      parameterConfiguration: { interfaceObjectToModifyParameter: { required: { listLength: { min: 1, max: 3 } } } },
    });
  }, undefined);
}

export async function renameActions() {
  return fromMakerIr(await renameIr(), { id: 'edits', displayName: 'Edits', description: '' }).actionTypes;
}
