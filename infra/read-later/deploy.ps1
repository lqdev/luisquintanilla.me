param(
    [Parameter(Mandatory)][string]$Location,
    [Parameter(Mandatory)][string]$ResourceGroupName,
    [Parameter(Mandatory)][string]$StorageAccountName,
    [Parameter(Mandatory)][string]$IdentityName,
    [switch]$Apply
)
$ErrorActionPreference = 'Stop'
$subscriptionId = az account show --query id -o tsv
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($subscriptionId)) {
    throw 'Sign in to the intended Azure subscription before deploying.'
}
$templateArgs = @(
    '--name', 'read-later',
    '--location', $Location,
    '--template-file', 'infra/read-later/main.bicep',
    '--subscription', $subscriptionId,
    '--parameters', "location=$Location", "resourceGroupName=$ResourceGroupName",
    "storageAccountName=$StorageAccountName", "identityName=$IdentityName"
)
az bicep build --file infra/read-later/main.bicep --stdout | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Bicep build failed.' }
if (-not $Apply) {
    $preview = az deployment sub what-if @templateArgs 2>&1 | Out-String
    $preview = [regex]::Replace($preview, '(?i)(?<=/subscriptions/)[0-9a-f-]{36}', '[redacted]')
    Write-Output $preview
    if ($LASTEXITCODE -ne 0) { throw 'Deployment preview failed.' }
    Write-Host 'Review the proposed resources. Rerun with -Apply to provision them.'
    exit
}
az deployment sub create @templateArgs --query properties.provisioningState -o tsv 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Azure provisioning failed.' }

# Resolve the local operator identity only at deployment time. Never write this
# identifier to source control, GitHub variables, deployment outputs, or logs.
$readerObjectId = az ad signed-in-user show --query id -o tsv 2>$null
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($readerObjectId)) {
    throw 'Could not resolve the signed-in Azure reader identity.'
}
$accountScope = az storage account show --resource-group $ResourceGroupName --name $StorageAccountName --query id -o tsv 2>$null
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($accountScope)) {
    throw 'Could not resolve the storage account scope.'
}
$readContainerScope = "$accountScope/blobServices/default/containers/read-later"
az role assignment create --assignee-object-id $readerObjectId --assignee-principal-type User --role 'Storage Blob Data Reader' --scope $readContainerScope *> $null
if ($LASTEXITCODE -ne 0) { throw 'Could not grant local read access to the book container.' }
az role assignment create --assignee-object-id $readerObjectId --assignee-principal-type User --role 'Storage Blob Delegator' --scope $accountScope *> $null
if ($LASTEXITCODE -ne 0) { throw 'Could not grant local delegated signing access.' }
Write-Host 'Read Later Azure resources provisioned.'
