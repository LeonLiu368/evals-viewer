#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 4444.83,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Lucia",
      "Mei",
      "Mariana",
      "Mateo",
      "Hoa"
    ],
    "unknown_members": []
  },
  "missing_information": [
    {
      "document": "lease_rent_page",
      "member": null
    }
  ],
  "snap": {
    "eligible": true,
    "monthly_benefit": 0
  },
  "wic": {
    "eligible_members": [
      "Mei",
      "Mariana",
      "Mateo",
      "Hoa"
    ],
    "unknown_members": []
  }
}
EOF
