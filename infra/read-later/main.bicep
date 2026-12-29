targetScope = 'subscription'

param location string
param resourceGroupName string
param storageAccountName string
param identityName string
param repository string = 'lqdev/luisquintanilla.me'

resource rg 'Microsoft.Resources/resourceGroups@2022-09-01' = {
  name: resourceGroupName
  location: location
  tags: {
    workload: 'read-later'
  }
}

module resources './resources.bicep' = {
  name: 'readLaterResources'
  scope: rg
  params: {
    location: location
    storageAccountName: storageAccountName
    identityName: identityName
    repository: repository
  }
}

output clientId string = resources.outputs.clientId
output tenantId string = tenant().tenantId
